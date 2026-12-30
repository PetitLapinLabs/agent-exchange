"""Fail closed before Windows install or test runs."""
import ctypes
import sys

def guard():
    if sys.platform.startswith("linux"):
        with open("/proc/meminfo") as f:
            available = next(int(x.split()[1]) for x in f if x.startswith("MemAvailable:")) // 1024
    elif sys.platform == "win32":
        # MEMORYSTATUSEX begins with two DWORDs followed by seven DWORDLONGs.
        class MemoryStatus(ctypes.Structure):
            _fields_ = [
                ("length", ctypes.c_uint32),
                ("load", ctypes.c_uint32),
                ("total_physical", ctypes.c_uint64),
                ("available_physical", ctypes.c_uint64),
                ("remaining", ctypes.c_uint64 * 5),
            ]
    
        status = MemoryStatus()
        status.length = ctypes.sizeof(status)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            sys.exit("GlobalMemoryStatusEx failed")
        available = status.available_physical >> 20
    else:
        sys.exit("Unsupported platform")
    print("available MiB", available, file=sys.stderr)
    if available < 1536:
        sys.exit("Need at least 1536 MiB available physical memory")


guard()
