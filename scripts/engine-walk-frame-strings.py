# For addresses inside a program file (offsets from its start, as the stack reader prints them): the function each lies in
# (from the file's unwind table) and the text constants that function refers to. Without symbol files this is what names a
# function: its trace-event names, log texts and source-file paths.
#   python frame-strings.py <exe> <hex offset> [<hex offset> ...]
import struct
import sys

path = sys.argv[1]
wanted = [int(a, 16) for a in sys.argv[2:]]
data = open(path, 'rb').read()
pe = struct.unpack_from('<I', data, 0x3C)[0]
sections_n = struct.unpack_from('<H', data, pe + 6)[0]
opt_size = struct.unpack_from('<H', data, pe + 20)[0]
opt = pe + 24
exception_rva, exception_size = struct.unpack_from('<II', data, opt + 112 + 3 * 8)
sections = []
for i in range(sections_n):
    at = opt + opt_size + i * 40
    name = data[at:at + 8].rstrip(b'\0').decode()
    vsize, vaddr, rsize, raw = struct.unpack_from('<IIII', data, at + 8)
    sections.append((name, vaddr, max(vsize, rsize), raw, rsize))


def offset_of(rva):
    for name, vaddr, size, raw, rsize in sections:
        if vaddr <= rva < vaddr + size:
            if rva - vaddr >= rsize:
                return None
            return raw + (rva - vaddr)
    return None


def section_of(rva):
    for name, vaddr, size, raw, rsize in sections:
        if vaddr <= rva < vaddr + size:
            return name
    return '?'


table = offset_of(exception_rva)
count = exception_size // 12


def function_of(rva):
    lo, hi = 0, count - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        begin, end, _ = struct.unpack_from('<III', data, table + mid * 12)
        if rva < begin:
            hi = mid - 1
        elif rva >= end:
            lo = mid + 1
        else:
            return begin, end
    return None


def text_at(rva):
    at = offset_of(rva)
    if at is None:
        return None
    end = at
    while end < len(data) and end - at < 200 and 32 <= data[end] < 127:
        end += 1
    if end - at >= 5 and end < len(data) and data[end] == 0:
        return data[at:end].decode('ascii')
    return None


for rva in wanted:
    found = function_of(rva)
    if not found:
        print('0x%x: in no function' % rva)
        continue
    begin, end = found
    start = offset_of(begin)
    code = data[start:start + (end - begin)]
    texts = []
    for i in range(len(code) - 7):
        # lea reg, [rip + disp32]: (48|4C) 8D (05|0D|15|1D|25|2D|35|3D)
        if code[i] in (0x48, 0x4C) and code[i + 1] == 0x8D and (code[i + 2] & 0xC7) == 0x05:
            target = begin + i + 7 + struct.unpack_from('<i', code, i + 3)[0]
            if section_of(target) == '.rdata':
                text = text_at(target)
                if text and text not in [t for _, t in texts]:
                    texts.append((begin + i, text))
    print('0x%x: function 0x%x-0x%x (%d bytes), at +0x%x' % (rva, begin, end, end - begin, rva - begin))
    for where, text in texts[:40]:
        mark = '<' if where < rva else '>'
        print('    %s 0x%x  %s' % (mark, where, text[:160]))
