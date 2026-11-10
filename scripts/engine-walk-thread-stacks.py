# Where each thread of a running process is: the call stack of every thread, read from outside (Windows, x64), for the
# process and every process under it.
#   python thread-stacks.py <pid> [max frames]
# Each thread is held for the moment its stack is read and let go again. Names come from what the program's files export
# (no symbol files are fetched), so a frame inside electron.exe reads as the nearest exported name plus a distance; a large
# distance means "somewhere after that name", not that function. The module+offset before it is exact.
import ctypes
import sys
from ctypes import wintypes

root = int(sys.argv[1])
max_frames = int(sys.argv[2]) if len(sys.argv) > 2 else 48

k32 = ctypes.WinDLL('kernel32', use_last_error=True)
dbg = ctypes.WinDLL('dbghelp', use_last_error=True)
psapi = ctypes.WinDLL('psapi', use_last_error=True)
ntdll = ctypes.WinDLL('ntdll')

PROCESS_QUERY_INFORMATION = 0x0400
PROCESS_VM_READ = 0x0010
THREAD_SUSPEND_RESUME = 0x0002
THREAD_GET_CONTEXT = 0x0008
THREAD_QUERY_INFORMATION = 0x0040
CONTEXT_FULL = 0x10000B  # AMD64: control | integer | floating point


class THREADENTRY32(ctypes.Structure):
    _fields_ = [('dwSize', wintypes.DWORD), ('cntUsage', wintypes.DWORD), ('th32ThreadID', wintypes.DWORD), ('th32OwnerProcessID', wintypes.DWORD),
                ('tpBasePri', wintypes.LONG), ('tpDeltaPri', wintypes.LONG), ('dwFlags', wintypes.DWORD)]


class PROCESSENTRY32(ctypes.Structure):
    _fields_ = [('dwSize', wintypes.DWORD), ('cntUsage', wintypes.DWORD), ('th32ProcessID', wintypes.DWORD), ('th32DefaultHeapID', ctypes.c_size_t),
                ('th32ModuleID', wintypes.DWORD), ('cntThreads', wintypes.DWORD), ('th32ParentProcessID', wintypes.DWORD), ('pcPriClassBase', wintypes.LONG),
                ('dwFlags', wintypes.DWORD), ('szExeFile', ctypes.c_char * 260)]


class SYMBOL_INFO(ctypes.Structure):
    _fields_ = [('SizeOfStruct', wintypes.ULONG), ('TypeIndex', wintypes.ULONG), ('Reserved', ctypes.c_uint64 * 2), ('Index', wintypes.ULONG), ('Size', wintypes.ULONG),
                ('ModBase', ctypes.c_uint64), ('Flags', wintypes.ULONG), ('Value', ctypes.c_uint64), ('Address', ctypes.c_uint64), ('Register', wintypes.ULONG),
                ('Scope', wintypes.ULONG), ('Tag', wintypes.ULONG), ('NameLen', wintypes.ULONG), ('MaxNameLen', wintypes.ULONG), ('Name', ctypes.c_char * 512)]


class FILETIME(ctypes.Structure):
    _fields_ = [('lo', wintypes.DWORD), ('hi', wintypes.DWORD)]


k32.OpenProcess.restype = wintypes.HANDLE
k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
k32.OpenThread.restype = wintypes.HANDLE
k32.OpenThread.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
k32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
k32.Thread32First.argtypes = [wintypes.HANDLE, ctypes.POINTER(THREADENTRY32)]
k32.Thread32Next.argtypes = [wintypes.HANDLE, ctypes.POINTER(THREADENTRY32)]
k32.Process32First.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32)]
k32.Process32Next.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32)]
k32.SuspendThread.argtypes = [wintypes.HANDLE]
k32.SuspendThread.restype = wintypes.DWORD
k32.ResumeThread.argtypes = [wintypes.HANDLE]
k32.GetThreadContext.argtypes = [wintypes.HANDLE, ctypes.c_void_p]
k32.GetThreadTimes.argtypes = [wintypes.HANDLE, ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME)]
k32.CloseHandle.argtypes = [wintypes.HANDLE]
dbg.SymSetOptions.argtypes = [wintypes.DWORD]
dbg.SymInitialize.argtypes = [wintypes.HANDLE, ctypes.c_char_p, wintypes.BOOL]
dbg.SymCleanup.argtypes = [wintypes.HANDLE]
dbg.SymFromAddr.argtypes = [wintypes.HANDLE, ctypes.c_uint64, ctypes.POINTER(ctypes.c_uint64), ctypes.POINTER(SYMBOL_INFO)]
dbg.SymFunctionTableAccess64.restype = ctypes.c_void_p
dbg.SymFunctionTableAccess64.argtypes = [wintypes.HANDLE, ctypes.c_uint64]
dbg.SymGetModuleBase64.restype = ctypes.c_uint64
dbg.SymGetModuleBase64.argtypes = [wintypes.HANDLE, ctypes.c_uint64]
dbg.StackWalk64.argtypes = [wintypes.DWORD, wintypes.HANDLE, wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
psapi.GetMappedFileNameA.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.c_char_p, wintypes.DWORD]
ntdll.NtQueryInformationProcess.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.ULONG, ctypes.POINTER(wintypes.ULONG)]

# Undecorated names, modules loaded when first needed, no questions, no symbol server.
dbg.SymSetOptions(0x2 | 0x4 | 0x200 | 0x80000)


def tree(top):
    """The process and every process under it: [(pid, parent, exe)]."""
    snapshot = k32.CreateToolhelp32Snapshot(0x2, 0)
    entry = PROCESSENTRY32()
    entry.dwSize = ctypes.sizeof(PROCESSENTRY32)
    everything = []
    more = k32.Process32First(snapshot, ctypes.byref(entry))
    while more:
        everything.append((entry.th32ProcessID, entry.th32ParentProcessID, entry.szExeFile.decode('ascii', 'replace')))
        more = k32.Process32Next(snapshot, ctypes.byref(entry))
    k32.CloseHandle(snapshot)
    wanted = {top}
    grew = True
    while grew:
        grew = False
        for pid, parent, _ in everything:
            if parent in wanted and pid not in wanted:
                wanted.add(pid)
                grew = True
    return [p for p in everything if p[0] in wanted]


def threads_of(pid):
    snapshot = k32.CreateToolhelp32Snapshot(0x4, 0)
    entry = THREADENTRY32()
    entry.dwSize = ctypes.sizeof(THREADENTRY32)
    found = []
    more = k32.Thread32First(snapshot, ctypes.byref(entry))
    while more:
        if entry.th32OwnerProcessID == pid:
            found.append(entry.th32ThreadID)
        more = k32.Thread32Next(snapshot, ctypes.byref(entry))
    k32.CloseHandle(snapshot)
    return found


def command_line(process):
    size = wintypes.ULONG(0)
    raw = ctypes.create_string_buffer(16384)
    if ntdll.NtQueryInformationProcess(process, 60, raw, 16384, ctypes.byref(size)) != 0:
        return ''
    length = ctypes.c_ushort.from_buffer(raw, 0).value
    return ctypes.wstring_at(ctypes.c_void_p.from_buffer(raw, 8).value, length // 2)


def name_of(process, address):
    where = '?'
    base = dbg.SymGetModuleBase64(process, address)
    path = ctypes.create_string_buffer(600)
    if base and psapi.GetMappedFileNameA(process, ctypes.c_void_p(base), path, 599):
        where = '%s+0x%x' % (path.value.decode('ascii', 'replace').replace(chr(92), '/').split('/')[-1], address - base)
    symbol = SYMBOL_INFO()
    symbol.SizeOfStruct = 88
    symbol.MaxNameLen = 500
    distance = ctypes.c_uint64(0)
    if dbg.SymFromAddr(process, address, ctypes.byref(distance), ctypes.byref(symbol)):
        return '%s  %s+0x%x' % (where, symbol.Name.decode('ascii', 'replace'), distance.value)
    return where


def processor_ms(thread):
    made, ended, kernel, user = FILETIME(), FILETIME(), FILETIME(), FILETIME()
    if not k32.GetThreadTimes(thread, ctypes.byref(made), ctypes.byref(ended), ctypes.byref(kernel), ctypes.byref(user)):
        return -1
    return (((kernel.hi << 32) | kernel.lo) + ((user.hi << 32) | user.lo)) // 10000


def stacks(pid, parent, exe):
    process = k32.OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, False, pid)
    if not process:
        print('process %d (%s, under %d): could not be opened (%d)' % (pid, exe, parent, ctypes.get_last_error()))
        return
    line = command_line(process)
    kind = ' '.join(part for part in line.split(' ') if part.startswith('--type=') or part.startswith('--utility-sub-type=')) or 'the main process'
    threads = threads_of(pid)
    print('process %d (%s, under %d): %s, %d threads' % (pid, exe, parent, kind, len(threads)))
    if not dbg.SymInitialize(process, b'C:\\no-symbol-files-here', True):
        print('  its memory could not be read (%d)' % ctypes.get_last_error())
        k32.CloseHandle(process)
        return
    for tid in threads:
        thread = k32.OpenThread(THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT | THREAD_QUERY_INFORMATION, False, tid)
        if not thread:
            print('thread %d: could not be opened' % tid)
            continue
        frames = []
        used = processor_ms(thread)
        held = k32.SuspendThread(thread) != 0xFFFFFFFF
        if not held:
            # A thread that is ending cannot be held; where it is can sometimes still be read.
            print('thread %d: could not be held (error %d), %d ms of processor time so far' % (tid, ctypes.get_last_error(), used))
        try:
            raw = ctypes.create_string_buffer(1232 + 32)
            context = (ctypes.addressof(raw) + 15) & ~15
            ctypes.c_uint32.from_address(context + 0x30).value = CONTEXT_FULL
            if k32.GetThreadContext(thread, context):
                frame = ctypes.create_string_buffer(1024)
                at = ctypes.addressof(frame)
                for offset, value in ((0, ctypes.c_uint64.from_address(context + 0xF8).value), (32, ctypes.c_uint64.from_address(context + 0xA0).value), (48, ctypes.c_uint64.from_address(context + 0x98).value)):
                    ctypes.c_uint64.from_address(at + offset).value = value
                    ctypes.c_uint32.from_address(at + offset + 12).value = 3  # flat addressing
                for _ in range(max_frames):
                    if not dbg.StackWalk64(0x8664, process, thread, at, context, None, ctypes.cast(dbg.SymFunctionTableAccess64, ctypes.c_void_p), ctypes.cast(dbg.SymGetModuleBase64, ctypes.c_void_p), None):
                        break
                    pc = ctypes.c_uint64.from_address(at).value
                    if not pc:
                        break
                    frames.append(pc)
        finally:
            if held:
                k32.ResumeThread(thread)
            k32.CloseHandle(thread)
        print('thread %d (%d frames, %d ms of processor time so far)' % (tid, len(frames), used))
        for pc in frames:
            print('    ' + name_of(process, pc))
    dbg.SymCleanup(process)
    k32.CloseHandle(process)


found = tree(root)
if not found:
    print('no such process:', root)
    sys.exit(2)
print('processes: ' + ', '.join('%d %s (under %d)' % (p[0], p[2], p[1]) for p in found))
# The asked process first, then the ones under it.
for pid, parent, exe in sorted(found, key=lambda p: p[0] != root):
    stacks(pid, parent, exe)
