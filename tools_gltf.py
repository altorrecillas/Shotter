# Lectura y escritura mínima de GLB (glTF 2.0 binario) en Python puro, para
# las herramientas de importación: accesores como arrays de numpy, añadir
# datos nuevos al búfer binario y guardar.
import json
import struct
import numpy as np

_CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
_NORM = {5120: 127.0, 5121: 255.0, 5122: 32767.0, 5123: 65535.0}


class GLB:
    def __init__(self, path):
        b = open(path, "rb").read()
        magic, ver, total = struct.unpack("<4sII", b[:12])
        if magic != b"glTF" or ver != 2:
            raise ValueError("no es un GLB 2.0")
        off = 12
        self.json, self.bin = None, b""
        while off < total:
            ln, typ = struct.unpack("<II", b[off:off + 8])
            chunk = b[off + 8:off + 8 + ln]
            if typ == 0x4E4F534A:
                self.json = json.loads(chunk)
            elif typ == 0x004E4942:
                self.bin = bytes(chunk)
            off += 8 + ln
        self.extra = bytearray()

    # ------------------------------------------------------------ lectura
    def view_bytes(self, vi):
        v = self.json["bufferViews"][vi]
        o = v.get("byteOffset", 0)
        data = self.bin + bytes(self.extra)
        return data[o:o + v["byteLength"]], v.get("byteStride")

    def accessor(self, ai, normalize=True):
        a = self.json["accessors"][ai]
        dt = _CT[a["componentType"]]
        nc = _NC[a["type"]]
        cnt = a["count"]
        if "bufferView" in a:
            raw, stride = self.view_bytes(a["bufferView"])
            ao = a.get("byteOffset", 0)
            isz = np.dtype(dt).itemsize * nc
            if stride and stride != isz:
                buf = np.frombuffer(raw, np.uint8)
                rows = np.stack([buf[ao + i * stride: ao + i * stride + isz] for i in range(cnt)])
                arr = rows.view(dt).reshape(cnt, nc)
            else:
                arr = np.frombuffer(raw, dt, count=cnt * nc, offset=ao).reshape(cnt, nc)
        else:
            arr = np.zeros((cnt, nc), dt)
        arr = arr.copy()
        sp = a.get("sparse")
        if sp:
            idx_raw, _ = self.view_bytes(sp["indices"]["bufferView"])
            idx = np.frombuffer(idx_raw, _CT[sp["indices"]["componentType"]], count=sp["count"],
                                offset=sp["indices"].get("byteOffset", 0))
            val_raw, _ = self.view_bytes(sp["values"]["bufferView"])
            val = np.frombuffer(val_raw, dt, count=sp["count"] * nc,
                                offset=sp["values"].get("byteOffset", 0)).reshape(-1, nc)
            arr[idx] = val
        if normalize and a.get("normalized") and a["componentType"] in _NORM:
            arr = np.maximum(arr.astype(np.float64) / _NORM[a["componentType"]], -1.0)
        return arr if nc > 1 else arr.reshape(-1)

    def image_bytes(self, ii):
        im = self.json["images"][ii]
        raw, _ = self.view_bytes(im["bufferView"])
        return raw, im.get("mimeType")

    # ------------------------------------------------------------ escritura
    def _append(self, data, target=None):
        base = len(self.bin) + len(self.extra)
        pad = (-base) % 4
        self.extra += b"\0" * pad
        base += pad
        self.extra += data
        bv = {"buffer": 0, "byteOffset": base, "byteLength": len(data)}
        if target:
            bv["target"] = target
        self.json["bufferViews"].append(bv)
        return len(self.json["bufferViews"]) - 1

    def add_accessor(self, arr, kind=None, target=None):
        arr = np.ascontiguousarray(arr)
        ct = {np.dtype(np.float32): 5126, np.dtype(np.uint32): 5125, np.dtype(np.uint16): 5123,
              np.dtype(np.uint8): 5121}[arr.dtype]
        nc = 1 if arr.ndim == 1 else arr.shape[1]
        kind = kind or {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[nc]
        vi = self._append(arr.tobytes(), target)
        acc = {"bufferView": vi, "componentType": ct, "count": int(arr.shape[0]), "type": kind}
        if ct == 5126 and kind == "VEC3":
            a2 = arr.reshape(-1, 3)
            acc["min"] = a2.min(0).tolist()
            acc["max"] = a2.max(0).tolist()
        self.json["accessors"].append(acc)
        return len(self.json["accessors"]) - 1

    def add_image(self, data, mime):
        vi = self._append(data)
        self.json.setdefault("images", []).append({"bufferView": vi, "mimeType": mime})
        return len(self.json["images"]) - 1

    def save(self, path, compact=False):
        J = self.json
        data = self.bin + bytes(self.extra)
        if compact:
            data = self._compact()
        J["buffers"] = [{"byteLength": len(data)}]
        js = json.dumps(J, separators=(",", ":")).encode()
        js += b" " * ((-len(js)) % 4)
        data += b"\0" * ((-len(data)) % 4)
        out = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(data))
        out += struct.pack("<II", len(js), 0x4E4F534A) + js
        out += struct.pack("<II", len(data), 0x004E4942) + data
        open(path, "wb").write(out)
        return len(out)

    def _compact(self):
        """reescribe el búfer con solo las vistas que alguien usa."""
        J = self.json
        used = set()
        for a in J.get("accessors", []):
            if "bufferView" in a:
                used.add(a["bufferView"])
            sp = a.get("sparse")
            if sp:
                used.add(sp["indices"]["bufferView"]); used.add(sp["values"]["bufferView"])
        for im in J.get("images", []):
            if "bufferView" in im:
                used.add(im["bufferView"])
        old = self.bin + bytes(self.extra)
        remap, views, out = {}, [], bytearray()
        for i, v in enumerate(J["bufferViews"]):
            if i not in used:
                continue
            o = v.get("byteOffset", 0)
            out += b"\0" * ((-len(out)) % 4)
            nv = dict(v)
            nv["byteOffset"] = len(out)
            out += old[o:o + v["byteLength"]]
            remap[i] = len(views)
            views.append(nv)
        J["bufferViews"] = views
        for a in J.get("accessors", []):
            if "bufferView" in a:
                a["bufferView"] = remap[a["bufferView"]]
            sp = a.get("sparse")
            if sp:
                sp["indices"]["bufferView"] = remap[sp["indices"]["bufferView"]]
                sp["values"]["bufferView"] = remap[sp["values"]["bufferView"]]
        for im in J.get("images", []):
            if "bufferView" in im:
                im["bufferView"] = remap[im["bufferView"]]
        self.bin, self.extra = bytes(out), bytearray()
        return bytes(out)
