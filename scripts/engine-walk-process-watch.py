# A process and every process under it, watched from outside until the first one is gone (Windows): one line each time a
# process appears, changes its number of threads, or is gone, with the time (ms since 1970) and the processor time it has used.
#   python process-watch.py <pid> [seconds at most]
import ctypes
import sys
import time
from ctypes import wintypes

root = int(sys.argv[1])
longest = float(sys.argv[2]) if len(sys.argv) > 2 else 120

k32 = ctypes.WinDLL('kernel32', use_last_error=True)
ntdll = ctypes.WinDLL('ntdll')


class THREADENTRY32(ctypes.Structure):
    _fields_ = [('dwSize', wintypes.DWORD), ('cntUsage', wintypes.DWORD), ('th32ThreadID', wintypes.DWORD), ('th32OwnerProcessID', wintypes.DWORD),
                ('tpBasePri', wintypes.LONG), ('tpDeltaPri', wintypes.LONG), ('dwFlags', wintypes.DWORD)]


class PROCESSENTRY32(ctypes.Structure):
    _fields_ = [('dwSize', wintypes.DWORD), ('cntUsage', wintypes.DWORD), ('th32ProcessID', wintypes.DWORD), ('th32DefaultHeapID', ctypes.c_size_t),
                ('th32ModuleID', wintypes.DWORD), ('cntThreads', wintypes.DWORD), ('th32ParentProcessID', wintypes.DWORD), ('pcPriClassBase', wintypes.LONG),
                ('dwFlags', wintypes.DWORD), ('szExeFile', ctypes.c_char * 260)]


class FILETIME(ctypes.Structure):
    _fields_ = [('lo', wintypes.DWORD), ('hi', wintypes.DWORD)]


k32.OpenProcess.restype = wintypes.HANDLE
k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
k32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
k32.Process32First.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32)]
k32.Process32Next.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32)]
k32.GetProcessTimes.argtypes = [wintypes.HANDLE, ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME)]
k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
k32.CloseHandle.argtypes = [wintypes.HANDLE]
ntdll.NtQueryInformationProcess.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.ULONG, ctypes.POINTER(wintypes.ULONG)]


def snapshot():
    handle = k32.CreateToolhelp32Snapshot(0x2, 0)
    entry = PROCESSENTRY32()
    entry.dwSize = ctypes.sizeof(PROCESSENTRY32)
    everything = {}
    more = k32.Process32First(handle, ctypes.byref(entry))
    while more:
        everything[entry.th32ProcessID] = (entry.th32ParentProcessID, entry.cntThreads)
        more = k32.Process32Next(handle, ctypes.byref(entry))
    k32.CloseHandle(handle)
    return everything


def kind_of(handle):
    size = wintypes.ULONG(0)
    raw = ctypes.create_string_buffer(16384)
    if not handle or ntdll.NtQueryInformationProcess(handle, 60, raw, 16384, ctypes.byref(size)) != 0:
        return '?'
    length = ctypes.c_ushort.from_buffer(raw, 0).value
    line = ctypes.wstring_at(ctypes.c_void_p.from_buffer(raw, 8).value, length // 2)
    parts = [p.replace('--type=', '').replace('--utility-sub-type=', '') for p in line.split(' ') if p.startswith('--type=') or p.startswith('--utility-sub-type=')]
    return ':'.join(parts) or 'main'


def used_ms(handle):
    made, ended, kernel, user = FILETIME(), FILETIME(), FILETIME(), FILETIME()
    if not handle or not k32.GetProcessTimes(handle, ctypes.byref(made), ctypes.byref(ended), ctypes.byref(kernel), ctypes.byref(user)):
        return -1, -1
    return ((kernel.hi << 32) | kernel.lo) // 10000, ((user.hi << 32) | user.lo) // 10000


def exit_code(handle):
    code = wintypes.DWORD(0)
    if handle and k32.GetExitCodeProcess(handle, ctypes.byref(code)):
        return code.value
    return -1


def say(text):
    print('%d %s' % (int(time.time() * 1000), text), flush=True)


known = {}  # pid -> { handle, kind, threads }
members = {root}
began = time.time()
while time.time() - began < longest:
    now = snapshot()
    for pid, (parent, threads) in now.items():
        if parent in members and pid not in members and parent in now:
            members.add(pid)
    for pid in sorted(members):
        if pid in now:
            threads = now[pid][1]
            if pid not in known:
                handle = k32.OpenProcess(0x1000 | 0x0400, False, pid) or k32.OpenProcess(0x1000, False, pid)
                known[pid] = {'handle': handle, 'kind': kind_of(handle), 'threads': None}
            if known[pid]['threads'] != threads:
                kernel, user = used_ms(known[pid]['handle'])
                say('%s %d: %d threads (processor time: %d ms in the system, %d ms of its own)' % (known[pid]['kind'], pid, threads, kernel, user))
                known[pid]['threads'] = threads
        elif pid in known and known[pid]['threads'] != 'gone':
            kernel, user = used_ms(known[pid]['handle'])
            say('%s %d: gone, exit code %d (processor time: %d ms in the system, %d ms of its own)' % (known[pid]['kind'], pid, exit_code(known[pid]['handle']), kernel, user))
            known[pid]['threads'] = 'gone'
    if root in known and known[root]['threads'] == 'gone':
        break
    if root not in now and root not in known:
        say('no such process: %d' % root)
        break
    time.sleep(0.1)
