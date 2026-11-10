# A process and every process under it, watched from outside until the first one is gone (Windows): one line each time a
# process appears, changes its number of threads or its priority, or is gone, with the time (ms since 1970), the processor
# time it has used and its priority (the base priority of its threads: 4 idle, 6 below normal, 8 normal; its priority for
# disk reads and for memory: 0 lowest, 2 and 5 the usual ones). Once a process is down to its last 3 threads, each of them is
# listed whenever what it waits for changes: whether it runs or waits, the kind of wait Windows names for it (a wait asked
# for by the program itself, a wait inside Windows, a wait for an answer from another process, a pause), how often it has
# been taken off the processor so far, its processor time, and its own priority (1 to 15; 8 is a usual thread of a usual
# program, and a thread below the busy threads of a machine with no idle processor only runs when Windows lets it, every few seconds).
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


WAITS = ['inside Windows (Executive)', 'for a free page', 'for a page read', 'for a pool allocation', 'a pause (DelayExecution)', 'suspended',
         'asked for by the program (UserRequest)', 'inside Windows (WrExecutive)', 'for a free page (Wr)', 'for a page read (Wr)', 'for a pool allocation (Wr)',
         'a pause (WrDelayExecution)', 'suspended (Wr)', 'asked for by the program (WrUserRequest)', 'for an event pair', 'on a queue (WrQueue)',
         'for an answer from another process (WrLpcReceive)', 'for an answer from another process (WrLpcReply)', 'for memory (WrVirtualMemory)', 'for a page to be written',
         'WrRendezvous', 'WrKeyedEvent', 'WrTerminated', 'WrProcessInSwap', 'WrCpuRateControl', 'WrCalloutStack', 'inside Windows (WrKernel)', 'for a resource lock (WrResource)',
         'for a push lock (WrPushLock)', 'for a mutex (WrMutex)', 'WrQuantumEnd', 'WrDispatchInt', 'WrPreempted', 'WrYieldExecution', 'for a fast mutex', 'for a guarded mutex',
         'for the process to be free of users (WrRundown)', 'for an answer from another process (WrAlpcQueue)', 'WrSpare']
STATES = ['being made', 'ready to run', 'running', 'about to run', 'ended', 'waiting', 'in between', 'ready, held back', 'held']
ntdll.NtQuerySystemInformation.argtypes = [ctypes.c_int, ctypes.c_void_p, wintypes.ULONG, ctypes.POINTER(wintypes.ULONG)]


def threads_of(pids):
    """For each of `pids`: its threads as (id, state, wait, times taken off the processor, ms in the system, ms of its own, priority now, base priority)."""
    size = wintypes.ULONG(1 << 20)
    while True:
        raw = ctypes.create_string_buffer(size.value)
        need = wintypes.ULONG(0)
        status = ntdll.NtQuerySystemInformation(5, raw, size.value, ctypes.byref(need))
        if status == 0:
            break
        if status & 0xFFFFFFFF != 0xC0000004:
            return {}
        size = wintypes.ULONG(max(need.value, size.value) + (1 << 16))
    found = {}
    at = 0
    while True:
        step = int.from_bytes(raw[at:at + 4], 'little')
        count = int.from_bytes(raw[at + 4:at + 8], 'little')
        pid = int.from_bytes(raw[at + 0x50:at + 0x58], 'little')
        if pid in pids:
            rows = []
            for i in range(count):
                t = at + 0x100 + i * 80
                kernel = int.from_bytes(raw[t:t + 8], 'little') // 10000
                user = int.from_bytes(raw[t + 8:t + 16], 'little') // 10000
                tid = int.from_bytes(raw[t + 0x30:t + 0x38], 'little')
                priority = int.from_bytes(raw[t + 0x38:t + 0x3C], 'little')
                base = int.from_bytes(raw[t + 0x3C:t + 0x40], 'little')
                switches = int.from_bytes(raw[t + 0x40:t + 0x44], 'little')
                state = int.from_bytes(raw[t + 0x44:t + 0x48], 'little')
                wait = int.from_bytes(raw[t + 0x48:t + 0x4C], 'little')
                rows.append((tid, STATES[state] if state < len(STATES) else str(state), WAITS[wait] if wait < len(WAITS) else str(wait), switches, kernel, user, priority, base))
            found[pid] = rows
        if not step:
            break
        at += step
    return found


def snapshot():
    handle = k32.CreateToolhelp32Snapshot(0x2, 0)
    entry = PROCESSENTRY32()
    entry.dwSize = ctypes.sizeof(PROCESSENTRY32)
    everything = {}
    more = k32.Process32First(handle, ctypes.byref(entry))
    while more:
        everything[entry.th32ProcessID] = (entry.th32ParentProcessID, entry.cntThreads, entry.pcPriClassBase)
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


def number_of(handle, what):
    value = wintypes.ULONG(0)
    size = wintypes.ULONG(0)
    if not handle or ntdll.NtQueryInformationProcess(handle, what, ctypes.byref(value), 4, ctypes.byref(size)) != 0:
        return -1
    return value.value


def priority_of(handle, base):
    # 33: the priority of its disk reads; 39: of its memory.
    return 'priority %d, disk %d, memory %d' % (base, number_of(handle, 33), number_of(handle, 39))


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
    for pid, (parent, threads, base) in now.items():
        if parent in members and pid not in members and parent in now:
            members.add(pid)
    few = set()
    for pid in sorted(members):
        if pid in now:
            threads = now[pid][1]
            if pid not in known:
                handle = k32.OpenProcess(0x1000 | 0x0400, False, pid) or k32.OpenProcess(0x1000, False, pid)
                known[pid] = {'handle': handle, 'kind': kind_of(handle), 'threads': None, 'priority': None}
            priority = priority_of(known[pid]['handle'], now[pid][2])
            if known[pid]['threads'] != threads or known[pid]['priority'] != priority:
                kernel, user = used_ms(known[pid]['handle'])
                say('%s %d: %d threads (processor time: %d ms in the system, %d ms of its own; %s)' % (known[pid]['kind'], pid, threads, kernel, user, priority))
                known[pid]['threads'] = threads
                known[pid]['priority'] = priority
            if threads <= 3:
                few.add(pid)
        elif pid in known and known[pid]['threads'] != 'gone':
            kernel, user = used_ms(known[pid]['handle'])
            say('%s %d: gone, exit code %d (processor time: %d ms in the system, %d ms of its own)' % (known[pid]['kind'], pid, exit_code(known[pid]['handle']), kernel, user))
            known[pid]['threads'] = 'gone'
    if few:
        for pid, rows in threads_of(few).items():
            for tid, state, wait, switches, kernel, user, priority, base in rows:
                what = state if state != 'waiting' else 'waiting ' + wait
                last = known[pid].setdefault('last', {})
                # Said when the kind of wait changes, and again each time it has been taken off the processor 50 more times.
                if tid not in last or last[tid][0] != what or switches - last[tid][1] >= 50:
                    say('%s %d: thread %d %s, priority %d (its base %d) (taken off the processor %d times; %d ms in the system, %d ms of its own)' % (known[pid]['kind'], pid, tid, what, priority, base, switches, kernel, user))
                    last[tid] = (what, switches)
    if root in known and known[root]['threads'] == 'gone':
        break
    if root not in now and root not in known:
        say('no such process: %d' % root)
        break
    time.sleep(0.1)
