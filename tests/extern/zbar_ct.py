import ctypes, numpy as np
z=ctypes.CDLL('libzbar.so.0')
for n in ('zbar_image_scanner_create','zbar_image_create','zbar_image_first_symbol','zbar_symbol_next'): getattr(z,n).restype=ctypes.c_void_p
z.zbar_symbol_get_data.restype=ctypes.c_char_p
def fourcc(s): return s[0]|(s[1]<<8)|(s[2]<<16)|(s[3]<<24)
_s=ctypes.c_void_p(z.zbar_image_scanner_create())
z.zbar_image_scanner_set_config(_s,0,0,0); z.zbar_image_scanner_set_config(_s,64,0,1)
def read(gray):
    h,w=gray.shape; b=np.ascontiguousarray(gray).tobytes()
    i=ctypes.c_void_p(z.zbar_image_create()); z.zbar_image_set_format(i,ctypes.c_ulong(fourcc(b'Y800'))); z.zbar_image_set_size(i,w,h)
    z.zbar_image_set_data(i,b,ctypes.c_ulong(len(b)),None); z.zbar_scan_image(_s,i)
    out=[]; s=z.zbar_image_first_symbol(i)
    while s:
        out.append(z.zbar_symbol_get_data(ctypes.c_void_p(s)).decode('utf-8','replace')); s=z.zbar_symbol_next(ctypes.c_void_p(s))
    z.zbar_image_destroy(i); return out
