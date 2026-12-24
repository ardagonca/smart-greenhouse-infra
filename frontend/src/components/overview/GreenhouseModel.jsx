import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Html, Lightformer, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Alüminyum çerçeveli sera; içeride sisleyicilerin altında asılı Vanda orkideler (Verdify'daki gerçek ürün kaydı).
// Birimler metre: genişlik 5 (x), uzunluk 10 (z), saçak 2.6, mahya 3.9. Kapı +z alınlığında.
const HW = 2.5;
const HL = 5;
const H = 2.6;
const RIDGE = 3.9;
const SLOPE = Math.atan2(RIDGE - H, HW);
const SLOPE_LEN = Math.hypot(HW, RIDGE - H);
const PANES_Z = 5;
const PANE_W = (2 * HL) / PANES_Z;
const FRAMES_Z = [-5, -3, -1, 1, 3, 5];
const RACK_X = [-1.95, -1.15, 1.15, 1.95];
const TRIM = '#12655e';
const ALU = '#f1f4f7';
const DARK = '#2b323b';
const yRoof = (x) => H + (RIDGE - H) * (1 - Math.abs(x) / HW);

const rngf = (seed) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/* ---------- yüzey dokuları (prosedürel) ---------- */
// Düz renkli yüzeyler plastik gibi duruyordu: gri tonlu gürültü hem rengi çarpar (map) hem kabartma verir (bumpMap).
// tile = bir karonun metre boyu; UV'ler Bake'te dünya koordinatından üretilir, her yüzeyde aynı ölçekte tekrar eder.
const TEX_SPEC = {
  grass: { tile: 3, lo: 0.46, oct: [[4, 0.35], [12, 0.3], [48, 0.2], [128, 0.15]], speck: 0.5, bump: 3 },
  soil: { tile: 2, lo: 0.52, oct: [[6, 0.4], [24, 0.3], [80, 0.3]], speck: 0.4, bump: 2 },
  concrete: { tile: 2.5, lo: 0.74, oct: [[3, 0.45], [16, 0.25], [96, 0.3]], speck: 0.1, bump: 0.6 },
  gravel: { tile: 1.2, lo: 0.5, oct: [[20, 0.3], [64, 0.7]], speck: 0.45, bump: 2.5 },
  wood: { tile: 1, lo: 0.58, oct: [[2, 0.3], [8, 0.4], [24, 0.3]], grain: true, bump: 1.2 },
};
const _tex = {};
function surf(name) {
  if (_tex[name]) return _tex[name];
  const { lo, oct, speck = 0, grain, tile } = TEX_SPEC[name];
  const N = 256;
  const rnd = rngf(name.charCodeAt(0) * 131 + name.length);
  const v = new Float32Array(N * N);
  oct.forEach(([cells, amp]) => {
    const cx = grain ? Math.max(1, Math.round(cells / 8)) : cells; // ahşap: lifler x boyunca uzar
    const cy = cells;
    const g = Float32Array.from({ length: cx * cy }, rnd);
    const at = (i, j) => g[(j % cy) * cx + (i % cx)]; // kenarda sarar: doku dikişsiz tekrar eder
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = (x / N) * cx; const fy = (y / N) * cy;
      const x0 = Math.floor(fx); const y0 = Math.floor(fy);
      const sx = (fx - x0) ** 2 * (3 - 2 * (fx - x0)); const sy = (fy - y0) ** 2 * (3 - 2 * (fy - y0));
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      v[y * N + x] += amp * (a + (b - a) * sy);
    }
  });
  for (let i = 0; i < N * N * speck * 0.05; i++) v[Math.floor(rnd() * N * N)] -= rnd() * 0.5; // tane / çakıl noktaları
  let mn = Infinity; let mx = -Infinity;
  v.forEach((x) => { mn = Math.min(mn, x); mx = Math.max(mx, x); });
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  v.forEach((x, i) => {
    const b = 255 * (lo + (1 - lo) * (x - mn) / (mx - mn));
    img.data.set([b, b, b, 255], i * 4);
  });
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.userData.tile = tile;
  return (_tex[name] = t);
}
const surfProps = (name) => name ? { map: surf(name), bumpMap: surf(name), bumpScale: TEX_SPEC[name].bump } : {};

// Kutu izdüşümü: yüzey normaline göre iki dünya ekseni UV olur
function worldUV(g, tile) {
  const p = g.attributes.position; const n = g.attributes.normal; const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)); const ay = Math.abs(n.getY(i)); const az = Math.abs(n.getZ(i));
    if (ay >= ax && ay >= az) uv.setXY(i, p.getX(i) / tile, p.getZ(i) / tile);
    else if (ax >= az) uv.setXY(i, p.getZ(i) / tile, p.getY(i) / tile);
    else uv.setXY(i, p.getX(i) / tile, p.getY(i) / tile);
  }
}

/* ---------- performans: sabit parçaları birleştir ---------- */
// Model ~1500 ayrı mesh'ten oluşuyor (her biri ayrı çizim komutu). Yüklenince hareketsiz, opak mesh'ler malzemeye göre
// birleştirilir (birkaç düzine çizim komutu). Dönen parçalar userData.dynamic ile işaretlenip dışarıda bırakılır;
// aynı saydam malzemeli cam paneller de tek mesh olur (tek tip cam, sıralama farkı görünmez); instanced mesh'ler ayrı kalır.
const KEEP = ['position', 'normal', 'uv'];
function Bake({ children }) {
  const ref = useRef();
  const gl = useThree((st) => st.gl);
  useLayoutEffect(() => {
    const root = ref.current;
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const buckets = new Map();
    const moved = [];
    root.traverse((o) => {
      const m = o.material;
      if (!o.isMesh || o.isInstancedMesh || !m || Array.isArray(m) || o.children.length) return;
      for (let q = o.parent; q && q !== root; q = q.parent) if (q.userData.dynamic) return;
      if (!KEEP.every((a) => o.geometry.attributes[a])) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      Object.keys(g.attributes).forEach((a) => !KEEP.includes(a) && g.deleteAttribute(a));
      g.morphAttributes = {};
      g.applyMatrix4(inv.clone().multiply(o.matrixWorld));
      if (m.map?.userData.tile) worldUV(g, m.map.userData.tile);
      const key = [m.type, m.color?.getHex(), m.emissive?.getHex(), m.emissiveIntensity, m.roughness, m.metalness, m.map?.uuid, m.side, m.flatShading, m.transparent, m.opacity, m.depthWrite, o.castShadow, o.receiveShadow].join('|');
      if (!buckets.has(key)) buckets.set(key, { m, cast: o.castShadow, recv: o.receiveShadow, geos: [] });
      buckets.get(key).geos.push(g);
      moved.push([o, o.parent]);
    });
    moved.forEach(([o, parent]) => parent.remove(o)); // sahneden çıkar: her karede matris güncellemesi de kalkar
    const added = [];
    buckets.forEach(({ m, cast, recv, geos }) => {
      const mesh = new THREE.Mesh(mergeGeometries(geos), m);
      Object.assign(mesh, { castShadow: cast, receiveShadow: recv });
      geos.forEach((g) => g.dispose());
      root.add(mesh);
      added.push(mesh);
    });
    gl.shadowMap.needsUpdate = true; // sahne sabit: gölge bir kez (ThreeDModel'de autoUpdate kapalı)
    return () => {
      added.forEach((x) => { root.remove(x); x.geometry.dispose(); });
      moved.forEach(([o, parent]) => parent.add(o));
      gl.shadowMap.needsUpdate = true;
    };
  }, [gl]);
  return <group ref={ref}>{children}</group>;
}

/* ---------- yapı taşları ---------- */
const Box = ({ size, pos = [0, 0, 0], rot, color = ALU, metal = 0.2, rough = 0.5, shadow = true, tex, children }) => (
  <mesh position={pos} rotation={rot} castShadow={shadow} receiveShadow>
    <boxGeometry args={size} />
    {children || <meshStandardMaterial color={color} roughness={rough} metalness={metal} {...surfProps(tex)} />}
  </mesh>
);
const Alu = (props) => <Box color={ALU} metal={0.3} rough={0.38} {...props} />;

const _up = new THREE.Vector3(0, 1, 0);
function Strut({ a, b, r = 0.03, color = ALU, seg = 10, metal = 0.2 }) {
  const { pos, quat, len } = useMemo(() => {
    const A = new THREE.Vector3(...a);
    const B = new THREE.Vector3(...b);
    const d = B.clone().sub(A);
    const length = d.length();
    return { quat: new THREE.Quaternion().setFromUnitVectors(_up, d.normalize()), pos: A.add(B).multiplyScalar(0.5), len: length };
  }, [a, b]);
  return (
    <mesh position={pos} quaternion={quat} castShadow>
      <cylinderGeometry args={[r, r, len, seg]} />
      <meshStandardMaterial color={color} metalness={metal} roughness={0.4} />
    </mesh>
  );
}

// PVC boru: noktalar arası silindir + dirsek
function Pipe({ pts, r = 0.04, color = '#f4f6f7' }) {
  return (
    <group>
      {pts.slice(1).map((p, i) => <Strut key={i} a={pts[i]} b={p} r={r} color={color} />)}
      {pts.slice(1, -1).map((p, i) => (
        <mesh key={i} position={p} castShadow>
          <sphereGeometry args={[r * 1.15, 14, 10]} />
          <meshStandardMaterial color={color} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

function Inst({ items, children }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const m = ref.current;
    const d = new THREE.Object3D();
    d.rotation.order = 'YZX';
    const c = new THREE.Color();
    items.forEach((it, i) => {
      d.position.set(...it.p);
      d.rotation.set(...(it.r || [0, 0, 0]));
      d.scale.set(...(it.s || [1, 1, 1]));
      d.updateMatrix();
      m.setMatrixAt(i, d.matrix);
      if (it.c) m.setColorAt(i, c.set(it.c));
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [items]);
  return <instancedMesh ref={ref} args={[null, null, items.length]} castShadow receiveShadow frustumCulled={false}>{children}</instancedMesh>;
}

const Glass = ({ opacity = 0.28, tint = '#68cccf' }) => (
  <meshPhysicalMaterial color={tint} transparent opacity={opacity} roughness={0.03} metalness={0.1} envMapIntensity={1.8} side={THREE.DoubleSide} depthWrite={false} />
);

/* ---------- çatı ---------- */
function RoofSlope({ side, ventAngle }) {
  const halfBars = Array.from({ length: PANES_Z * 2 - 1 }, (_, k) => -HL + (PANE_W / 2) * (k + 1)).filter((z) => !FRAMES_Z.includes(z));
  return (
    <group position={[(side * HW) / 2, (H + RIDGE) / 2, 0]} rotation={[0, 0, -side * SLOPE]}>
      {[-1, 1].map((r, ri) => Array.from({ length: PANES_Z }, (_, k) => {
        if (side === 1 && ri === 0 && k === 2) return null; // havalandırma kapağı
        return (
          <mesh key={`${ri}-${k}`} position={[(r * SLOPE_LEN) / 4, 0, -HL + PANE_W * (k + 0.5)]}>
            <boxGeometry args={[SLOPE_LEN / 2 - 0.05, 0.02, PANE_W - 0.05]} />
            <Glass />
          </mesh>
        );
      }))}
      {FRAMES_Z.map((z) => <Alu key={z} color={Math.abs(z) === HL ? TRIM : ALU} size={[SLOPE_LEN + 0.1, 0.11, 0.1]} pos={[0, 0.03, z]} />)}
      {[-SLOPE_LEN / 2, 0, SLOPE_LEN / 2].map((x) => <Alu key={x} size={[0.07, 0.08, 2 * HL + 0.1]} pos={[x, 0.03, 0]} />)}
      {halfBars.map((z) => <Alu key={z} size={[SLOPE_LEN, 0.03, 0.03]} pos={[0, 0.02, z]} />)}

      {side === 1 && (
        <group position={[-SLOPE_LEN / 2, 0.03, -HL + PANE_W * 2.5]}>
          <group rotation={[0, 0, ventAngle]}>
            <mesh position={[SLOPE_LEN / 4, 0, 0]}>
              <boxGeometry args={[SLOPE_LEN / 2 - 0.08, 0.02, PANE_W - 0.1]} />
              <Glass opacity={0.22} />
            </mesh>
            <Alu size={[SLOPE_LEN / 2 - 0.06, 0.05, 0.05]} pos={[SLOPE_LEN / 4, 0, (PANE_W - 0.08) / 2]} />
            <Alu size={[SLOPE_LEN / 2 - 0.06, 0.05, 0.05]} pos={[SLOPE_LEN / 4, 0, -(PANE_W - 0.08) / 2]} />
            <Alu size={[0.05, 0.05, PANE_W - 0.08]} pos={[SLOPE_LEN / 2 - 0.04, 0, 0]} />
          </group>
          {[-1, 1].map((s) => <Strut key={s} a={[SLOPE_LEN / 4 + 0.2, 0.02, s * 0.5]} b={[SLOPE_LEN / 2 - 0.1, 0.4, s * 0.5]} r={0.014} color="#9aa6b2" metal={0.7} />)}
        </group>
      )}
    </group>
  );
}

function Bracket({ pos, size = 0.15 }) {
  return <Box size={[size, size, size]} pos={pos} color="#59636e" metal={0.3} />;
}

/* ---------- duvarlar, alınlıklar, kapı ---------- */
function GableEnd({ z, door }) {
  const shape = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-HW, 0); s.lineTo(HW, 0); s.lineTo(HW, H); s.lineTo(0, RIDGE); s.lineTo(-HW, H);
    return s;
  }, []);
  const fan = useRef();
  useFrame((_, dt) => { if (fan.current) fan.current.rotation.z -= dt * 4; });
  return (
    <group position={[0, 0, z]}>
      <mesh><shapeGeometry args={[shape]} /><Glass opacity={0.1} /></mesh>
      {/* alt kuşak, alt ve orta raylar */}
      <Alu color={TRIM} size={[2 * HW, 0.2, 0.07]} pos={[0, 0.1, 0]} />
      <Alu size={[2 * HW, 0.06, 0.06]} pos={[0, 1.3, 0]} />
      <Alu size={[2 * HW, 0.07, 0.07]} pos={[0, H, 0]} />
      {/* dikmeler */}
      {[-1.7, -0.9, 0.9, 1.7].map((x) => <Alu key={x} size={[0.05, H, 0.05]} pos={[x, H / 2, 0]} />)}
      {[-1.25, 0, 1.25].map((x) => <Alu key={x} size={[0.045, yRoof(x) - H + 0.02, 0.045]} pos={[x, (yRoof(x) + H) / 2, 0]} />)}
      {door && (
        <group>
          {[-0.62, 0.62].map((x) => <Alu key={x} color={TRIM} size={[0.07, 2.2, 0.08]} pos={[x, 1.1, 0.01]} />)}
          <Alu color={TRIM} size={[1.32, 0.07, 0.08]} pos={[0, 2.2, 0.01]} />
          <Alu size={[0.05, 2.1, 0.06]} pos={[0, 1.08, 0.03]} />
          <Alu size={[1.2, 0.05, 0.05]} pos={[0, 1.1, 0.03]} />
          <mesh position={[0, 1.1, 0.02]}><boxGeometry args={[1.2, 2.1, 0.015]} /><Glass opacity={0.12} /></mesh>
          {[-0.08, 0.08].map((x) => <Box key={x} size={[0.025, 0.4, 0.04]} pos={[x, 1.05, 0.07]} color="#f1f4f6" metal={0.9} rough={0.2} />)}
          {[-0.62, 0.62].map((x) => [0.3, 1.1, 1.9].map((y) => <Box key={`${x}${y}`} size={[0.04, 0.1, 0.05]} pos={[x, y, 0.05]} color="#59636e" metal={0.6} shadow={false} />))}
          <Box size={[1.2, 0.2, 0.02]} pos={[0, 0.12, 0.035]} color="#aab5c0" metal={0.7} shadow={false} />
          <Box size={[0.5, 0.025, 0.03]} pos={[-0.3, 1.0, 0.07]} color="#e6ebef" metal={0.9} rough={0.2} shadow={false} />
          <Box size={[0.5, 0.025, 0.03]} pos={[0.3, 1.0, 0.07]} color="#e6ebef" metal={0.9} rough={0.2} shadow={false} />
          <Box size={[0.2, 0.05, 0.06]} pos={[0.45, 2.15, 0.06]} color="#59636e" metal={0.5} shadow={false} />
          <Box size={[1.3, 0.04, 0.12]} pos={[0, 0.03, 0.06]} color="#9aa6b2" metal={0.6} shadow={false} />
        </group>
      )}
      {/* gable'daki küçük egzoz fanı */}
      <group position={[1.25, 3.08, 0.05]}>
        <mesh><torusGeometry args={[0.2, 0.025, 8, 24]} /><meshStandardMaterial color={ALU} metalness={0.7} roughness={0.3} /></mesh>
        <mesh position={[0, 0, -0.01]}><circleGeometry args={[0.2, 24]} /><meshStandardMaterial color="#9aa6b2" transparent opacity={0.5} /></mesh>
        <group ref={fan} userData={{ dynamic: true }}>
          {[0, 1, 2, 3].map((i) => <Box key={i} size={[0.17, 0.06, 0.01]} pos={[0.08, 0, 0]} rot={[0.4, 0, (i * Math.PI) / 2]} color="#2a303a" shadow={false} />)}
        </group>
      </group>
    </group>
  );
}

function SideWall({ x }) {
  return (
    <group>
      <mesh position={[x, H / 2 + 0.1, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[2 * HL, H - 0.2]} /><Glass opacity={0.1} /></mesh>
      <Alu size={[0.07, 0.2, 2 * HL + 0.1]} pos={[x, 0.1, 0]} />
      <Alu size={[0.06, 0.06, 2 * HL]} pos={[x, 1.3, 0]} />
      <Alu size={[0.09, 0.09, 2 * HL + 0.2]} pos={[x, H, 0]} />
      {Array.from({ length: PANES_Z * 2 }, (_, k) => -HL + PANE_W / 2 * (k + 1)).filter((z) => !FRAMES_Z.includes(z) && Math.abs(z) < HL).map((z) => (
        <Alu key={z} size={[0.04, H, 0.04]} pos={[x, H / 2, z]} />
      ))}
      {/* oluk */}
      <Box size={[0.22, 0.1, 2 * HL + 0.2]} pos={[x + Math.sign(x) * 0.12, H - 0.04, 0]} color="#c5ced6" metal={0.85} rough={0.25} />
    </group>
  );
}

const STEELD = '#3a4450';
const BOLT = '#8d98a4';

// a'dan b'ye dikdörtgen profilli kiriş (yerel z ekseni a->b)
function BeamAB({ a, b, w = 0.06, h = 0.09, color = ALU, metal = 0.35, rough = 0.38 }) {
  const { pos, quat, len } = useMemo(() => {
    const A = new THREE.Vector3(...a);
    const B = new THREE.Vector3(...b);
    const dir = B.clone().sub(A);
    const up = Math.abs(dir.clone().normalize().y) > 0.95 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const m = new THREE.Matrix4().lookAt(B, A, up);
    return { quat: new THREE.Quaternion().setFromRotationMatrix(m), pos: A.clone().add(B).multiplyScalar(0.5), len: dir.length() };
  }, [a, b]);
  return (
    <mesh position={pos} quaternion={quat} castShadow receiveShadow>
      <boxGeometry args={[w, h, len]} />
      <meshStandardMaterial color={color} metalness={metal} roughness={rough} />
    </mesh>
  );
}

function Frame() {
  const bolts = useMemo(() => {
    const it = [];
    [-HW, HW].forEach((x) => FRAMES_Z.forEach((z) => {
      [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([sx, sz]) => {
        it.push({ p: [x + sx * 0.1, 0.06, z + sz * 0.1] });
        it.push({ p: [x + sx * 0.06, H + 0.06, z + sz * 0.06] });
      });
      [0.3, 0.9, 1.5, 2.1].forEach((y) => it.push({ p: [x + Math.sign(-x) * 0.0 + (x < 0 ? -0.075 : 0.075), y, z + 0.0], r: [0, 0, Math.PI / 2] }));
      const s = x < 0 ? 1 : -1;
      it.push({ p: [x + s * 0.5, yRoof(x + s * 0.5) - 0.1, z + 0.04] }, { p: [x + s * 0.5, yRoof(x + s * 0.5) - 0.1, z - 0.04] });
      it.push({ p: [x, H - 0.5, z + 0.04] }, { p: [x, H - 0.5, z - 0.04] });
    }));
    FRAMES_Z.forEach((z) => it.push({ p: [0, RIDGE - 0.02, z + 0.05] }, { p: [0, RIDGE - 0.02, z - 0.05] }));
    return it;
  }, []);
  const diag = (z0, z1, x) => [
    [[x, 0.45, z0], [x, H - 0.35, z1]],
    [[x, 0.45, z1], [x, H - 0.35, z0]],
  ];
  return (
    <group>
      {[-HW, HW].map((x) => FRAMES_Z.map((z) => {
        const s = x < 0 ? 1 : -1;
        return (
          <group key={`${x}-${z}`}>
            {/* kolon: ana profil + dış flanş + conta çizgisi */}
            <Alu size={[0.08, H, 0.08]} pos={[x, H / 2, z]} />
            <Alu size={[0.14, H - 0.1, 0.022]} pos={[x - s * 0.01, H / 2, z]} />
            <Box size={[0.012, H - 0.1, 0.1]} pos={[x + s * 0.045, H / 2, z]} color="#3b434d" shadow={false} />
            {/* taban plakası, grout, kolon başlığı */}
            <Box size={[0.3, 0.035, 0.3]} pos={[x, 0.07, z]} color="#9aa6b2" metal={0.6} rough={0.35} />
            <Box size={[0.2, 0.03, 0.2]} pos={[x, 0.11, z]} color="#7f8b97" metal={0.6} />
            <Box size={[0.17, 0.035, 0.17]} pos={[x, H + 0.02, z]} color="#9aa6b2" metal={0.6} />
            <Bracket pos={[x, H + 0.1, z]} size={0.1} />
            {/* diz payandası (knee brace) */}
            <BeamAB a={[x, H - 0.55, z]} b={[x + s * 0.6, yRoof(x + s * 0.6) - 0.06, z]} w={0.035} h={0.05} />
            {/* köşe takviye plakası */}
            <Box size={[0.2, 0.28, 0.02]} pos={[x + s * 0.06, H - 0.12, z + 0.05]} color="#cfd6dc" metal={0.5} />
            <Box size={[0.2, 0.28, 0.02]} pos={[x + s * 0.06, H - 0.12, z - 0.05]} color="#cfd6dc" metal={0.5} />
          </group>
        );
      }))}

      {/* çatı kirişleri: dikdörtgen profil + üst flanş */}
      {FRAMES_Z.map((z) => (
        <group key={z}>
          {[-1, 1].map((s) => (
            <group key={s}>
              <BeamAB a={[s * HW, H, z]} b={[0, RIDGE, z]} w={0.055} h={0.1} />
              <BeamAB a={[s * HW, H + 0.055, z]} b={[0, RIDGE + 0.055, z]} w={0.1} h={0.015} color="#cfd6dc" />
              <BeamAB a={[s * HW, H, z]} b={[0, RIDGE, z]} w={0.02} h={0.105} color="#3b434d" metal={0.2} />
            </group>
          ))}
        </group>
      ))}
      {/* gergi kirişleri + kral dikme + Warren köşegenleri */}
      {[-5, -1, 3, 5].map((z) => (
        <group key={z}>
          <Alu size={[2 * HW, 0.07, 0.06]} pos={[0, H, z]} />
          <Alu size={[0.05, RIDGE - H, 0.05]} pos={[0, (H + RIDGE) / 2, z]} />
          <BeamAB a={[0, H, z]} b={[-1.25, yRoof(-1.25), z]} w={0.035} h={0.035} />
          <BeamAB a={[0, H, z]} b={[1.25, yRoof(1.25), z]} w={0.035} h={0.035} />
          <BeamAB a={[-1.25, H, z]} b={[-0.65, yRoof(-0.65), z]} w={0.03} h={0.03} />
          <BeamAB a={[1.25, H, z]} b={[0.65, yRoof(0.65), z]} w={0.03} h={0.03} />
          <BeamAB a={[-HW, H, z]} b={[-1.25, yRoof(-1.25), z]} w={0.03} h={0.03} />
          <BeamAB a={[HW, H, z]} b={[1.25, yRoof(1.25), z]} w={0.03} h={0.03} />
        </group>
      ))}
      {/* aşıklar (purlin) */}
      {[-2.2, -1.25, 1.25, 2.2].map((x) => <Alu key={x} size={[0.05, 0.065, 2 * HL]} pos={[x, yRoof(x) - 0.065, 0]} />)}
      {/* mahya + conta */}
      <Alu size={[0.13, 0.13, 2 * HL + 0.2]} pos={[0, RIDGE + 0.04, 0]} />
      <Box size={[0.16, 0.025, 2 * HL + 0.2]} pos={[0, RIDGE + 0.115, 0]} color="#3b434d" shadow={false} />
      <Box size={[0.1, 0.1, 2 * HL + 0.2]} pos={[-HW, H, 0]} color={ALU} metal={0.3} />
      <Box size={[0.1, 0.1, 2 * HL + 0.2]} pos={[HW, H, 0]} color={ALU} metal={0.3} />
      <Bracket pos={[0, RIDGE + 0.06, -HL]} size={0.12} />
      <Bracket pos={[0, RIDGE + 0.06, HL]} size={0.12} />

      {/* rüzgar çaprazları: yan duvarlarda ilk ve son aralık */}
      {[-HW, HW].map((x) => [[-5, -3], [3, 5]].map(([z0, z1]) => diag(z0 + 0.1, z1 - 0.1, x).map(([a, b], i) => (
        <group key={`${x}-${z0}-${i}`}>
          <Strut a={a} b={b} r={0.008} color={STEELD} metal={0.7} seg={6} />
          <Box size={[0.05, 0.05, 0.1]} pos={[x, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]} color="#8d98a4" metal={0.7} shadow={false} />
        </group>
      ))))}

      {/* beton temel kuşağı */}
      {[-1, 1].map((s) => <Box key={s} size={[0.3, 0.14, 2 * HL + 0.5]} pos={[s * (HW + 0.02), 0.04, 0]} color="#d6dade" rough={0.9} tex="concrete" />)}
      {[-1, 1].map((s) => <Box key={s} size={[2 * HW + 0.3, 0.14, 0.3]} pos={[0, 0.04, s * (HL + 0.02)]} color="#d6dade" rough={0.9} tex="concrete" />)}

      {/* iniş boruları + kelepçeler (varil köşesi hariç) */}
      {[[-1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => (
        <group key={`${sx}${sz}`}>
          <Strut a={[sx * (HW + 0.25), 0.1, sz * (HL - 0.25)]} b={[sx * (HW + 0.25), H - 0.12, sz * (HL - 0.25)]} r={0.035} color="#cfd6dc" metal={0.5} />
          {[0.5, 1.4, 2.3].map((y) => <Box key={y} size={[0.1, 0.04, 0.1]} pos={[sx * (HW + 0.25), y, sz * (HL - 0.25)]} color="#59636e" metal={0.5} shadow={false} />)}
        </group>
      ))}
      {/* oluk askıları */}
      {[-1, 1].map((s) => FRAMES_Z.map((z) => <Box key={`${s}${z}`} size={[0.2, 0.03, 0.04]} pos={[s * (HW + 0.1), H - 0.07, z]} color="#59636e" metal={0.5} shadow={false} />))}

      <Inst items={bolts}><cylinderGeometry args={[0.014, 0.014, 0.03, 6]} /><meshStandardMaterial color={BOLT} metalness={0.8} roughness={0.3} /></Inst>
    </group>
  );
}

/* ---------- asılı Vanda orkideler (Verdify kaydı: Vanda Orchids, saksısız, orta bölgede sisleyicilerin altında) ---------- */
// Şerit yaprak: boyunca yükselip uca doğru sarkan, ortadan hafif V katlı
function useStrapGeo() {
  return useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1, 10, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) + 0.5; // 0..1 yaprak boyunca
      const v = p.getY(i); // -0.5..0.5 enine
      const zz = v * (1 - Math.pow(u, 3) * 0.55); // uca doğru incelir
      p.setXYZ(i, u, 0.7 * u - 1.05 * u * u + Math.abs(zz) * 0.08, zz);
    }
    g.computeVertexNormals();
    return g;
  }, []);
}

const ORCHID_COLORS = ['#8e44ad', '#a55eea', '#d63384', '#c2185b', '#7b5cd6', '#b0479a'];
const RAIL_Y = 2.22;
function Racks() {
  const strapGeo = useStrapGeo();
  const d = useMemo(() => {
    const rnd = rngf(5);
    const leaves = []; const roots = []; const baskets = []; const hangers = []; const flowers = []; const nozzles = [];
    RACK_X.forEach((x) => {
      for (let z = -3.3; z <= 3.31; z += 0.44) {
        const hang = 0.18 + rnd() * 0.28;
        const yb = RAIL_Y - hang;
        const px = x + (rnd() - 0.5) * 0.06; const pz = z + (rnd() - 0.5) * 0.08;
        hangers.push({ p: [px, yb + hang / 2, pz], s: [1, hang, 1] });
        baskets.push({ p: [px, yb, pz], r: [0, rnd() * 1.5, 0] });
        const fan = rnd() * Math.PI; // iki sıralı yaprak düzleminin yönü
        const nl = 8 + Math.floor(rnd() * 4);
        for (let k = 0; k < nl; k++) {
          const top = k / (nl - 1); // 0 alt, 1 üst
          const L = 0.38 - top * 0.14 + rnd() * 0.05;
          leaves.push({
            p: [px, yb + 0.04 + k * 0.022, pz],
            r: [0, -(fan + (k % 2 ? Math.PI : 0) + (rnd() - 0.5) * 0.35), 0.25 + top * 0.75 + (rnd() - 0.5) * 0.15],
            s: [L, L * 0.55, 0.05 + rnd() * 0.01],
            c: new THREE.Color().setHSL(0.27 + rnd() * 0.04, 0.42, 0.3 + rnd() * 0.08).getStyle(),
          });
        }
        // hava kökleri: sepetin altından sarkar, zemine değmez
        const nr = 6 + Math.floor(rnd() * 5);
        for (let k = 0; k < nr; k++) {
          const len = Math.min(yb - 0.25, 0.35 + rnd() * 0.6);
          roots.push({ p: [px + (rnd() - 0.5) * 0.1, yb - 0.035 - len / 2, pz + (rnd() - 0.5) * 0.1], r: [(rnd() - 0.5) * 0.2, 0, (rnd() - 0.5) * 0.2], s: [1, len, 1], c: new THREE.Color().setHSL(0.22 + rnd() * 0.05, 0.12, 0.62 + rnd() * 0.12).getStyle() });
        }
        // çiçek salkımı: yaprak düzlemine dik çıkar, yukarı kavislenir
        if (rnd() < 0.6) {
          const a = fan + Math.PI / 2 + (rnd() < 0.5 ? Math.PI : 0);
          const col = ORCHID_COLORS[Math.floor(rnd() * ORCHID_COLORS.length)];
          const nf = 5 + Math.floor(rnd() * 4);
          for (let t = 0; t < nf; t++) {
            const r = 0.07 + t * 0.04;
            flowers.push({ p: [px + Math.cos(a) * r, yb + 0.14 + t * 0.028 - t * t * 0.002, pz - Math.sin(a) * r], r: [0, a + Math.PI / 2, 0], s: [0.045, 0.045, 0.015], c: col });
          }
        }
      }
      for (let z = -3.2; z <= 3.21; z += 0.8) nozzles.push({ p: [x, RAIL_Y + 0.06, z], r: [Math.PI, 0, 0] });
    });
    return { leaves, roots, baskets, hangers, flowers, nozzles };
  }, []);
  return (
    <group>
      <Inst items={d.leaves}><primitive object={strapGeo} attach="geometry" /><meshStandardMaterial roughness={0.45} side={THREE.DoubleSide} /></Inst>
      <Inst items={d.roots}><cylinderGeometry args={[0.006, 0.004, 1, 5]} /><meshStandardMaterial roughness={0.7} /></Inst>
      <Inst items={d.baskets}><boxGeometry args={[0.15, 0.07, 0.15]} /><meshStandardMaterial color="#a37a47" roughness={0.9} /></Inst>
      <Inst items={d.hangers}><cylinderGeometry args={[0.004, 0.004, 1, 4]} /><meshStandardMaterial color="#59636e" metalness={0.6} roughness={0.4} /></Inst>
      <Inst items={d.flowers}><sphereGeometry args={[1, 10, 6]} /><meshStandardMaterial roughness={0.5} /></Inst>
      <Inst items={d.nozzles}><coneGeometry args={[0.018, 0.04, 6]} /><meshStandardMaterial color="#2c3641" roughness={0.5} /></Inst>
      {RACK_X.map((x) => (
        <group key={x}>
          {/* askı rayı + sisleme hattı */}
          <Alu size={[0.04, 0.05, 7.2]} pos={[x, RAIL_Y, 0]} />
          <Strut a={[x, RAIL_Y + 0.08, -3.6]} b={[x, RAIL_Y + 0.08, 3.6]} r={0.016} color={SUP} />
          {[-3.4, 0, 3.4].map((z) => (
            <group key={z}>
              <Alu size={[0.5, 0.05, 0.05]} pos={[x, RAIL_Y + 0.04, z]} />
              {[-0.22, 0.22].map((dx) => (
                <group key={dx}>
                  <Alu size={[0.05, 2.3, 0.05]} pos={[x + dx, 1.15, z]} />
                  <Box size={[0.07, 0.02, 0.07]} pos={[x + dx, 0.05, z]} color="#9aa6b2" metal={0.5} shadow={false} />
                </group>
              ))}
            </group>
          ))}
          <Strut a={[x, 0.1, -3.9]} b={[x, 0.1, 3.4]} r={0.04} color={RET} />
          {[-1, 1].map((sg) => <Strut key={sg} a={[x, 0.1, sg * 3.9]} b={[x, RAIL_Y + 0.08, sg * 3.9]} r={0.03} color={sg > 0 ? SUP : RET} />)}
          <Strut a={[x, RAIL_Y + 0.08, 3.6]} b={[x, RAIL_Y + 0.08, 3.9]} r={0.016} color={SUP} />
        </group>
      ))}
    </group>
  );
}

function HafFan({ z, spin = true }) {
  const blades = useRef();
  useFrame((_, dt) => { if (blades.current && spin) blades.current.rotation.z -= dt * 6; });
  return (
    <group position={[0, 2.05, z]}>
      <mesh><torusGeometry args={[0.34, 0.03, 8, 28]} /><meshStandardMaterial color="#59636e" metalness={0.5} roughness={0.4} /></mesh>
      {Array.from({ length: 8 }, (_, i) => <Box key={i} size={[0.3, 0.008, 0.008]} pos={[Math.cos((i * Math.PI) / 4) * 0.16, Math.sin((i * Math.PI) / 4) * 0.16, 0.05]} rot={[0, 0, (i * Math.PI) / 4]} color="#aab5c0" metal={0.8} shadow={false} />)}
      <group ref={blades} userData={{ dynamic: true }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <group key={i} rotation={[0, 0, (i * Math.PI * 2) / 5]}><Box size={[0.26, 0.1, 0.01]} pos={[0.17, 0, 0]} rot={[0.5, 0, 0]} color="#e4e9ee" shadow={false} /></group>
        ))}
        <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.06, 0.06, 0.1, 12]} /><meshStandardMaterial color="#3a4450" /></mesh>
      </group>
      {[-0.28, 0.28].map((dx) => <Strut key={dx} a={[dx, 0.3, 0]} b={[dx, H - 2.05, 0]} r={0.008} color="#8d98a4" metal={0.7} seg={5} />)}
    </group>
  );
}

function Cabinet() {
  return (
    <group position={[-2.3, 1.3, -4.88]}>
      <Box size={[0.4, 0.55, 0.14]} color="#cfd6dc" metal={0.4} />
      <Box size={[0.34, 0.49, 0.012]} pos={[0, 0, 0.075]} color="#e6ebef" shadow={false} />
      <Box size={[0.06, 0.03, 0.012]} pos={[-0.1, 0.14, 0.085]} color="#9dffb8" shadow={false}><meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={2} /></Box>
      <Box size={[0.06, 0.03, 0.012]} pos={[0.0, 0.14, 0.085]} color="#fbbf24" shadow={false}><meshStandardMaterial color="#f59e0b" emissive="#f59e0b" emissiveIntensity={1.4} /></Box>
      <Strut a={[0, 0.28, 0]} b={[0, 1.15, 0]} r={0.015} color="#59636e" />
    </group>
  );
}

/* ---------- sera içi ayrıntılar ---------- */
const LED = (color, i = 2) => <meshStandardMaterial color={color} emissive={color} emissiveIntensity={i} />;

// Sıcaklık/nem sensör düğümü: radyasyon kalkanı (üst üste tabaklar) + elektronik kutu; s: bağlı olduğu dikmenin yönü
function SensorNode({ pos, s = 1 }) {
  return (
    <group position={pos}>
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i} position={[0, i * 0.026, 0]} castShadow>
          <cylinderGeometry args={[0.07 - i * 0.004, 0.078 - i * 0.004, 0.011, 16]} />
          <meshStandardMaterial color="#f4f6f7" roughness={0.6} />
        </mesh>
      ))}
      <mesh position={[0, 0.13, 0]}><coneGeometry args={[0.062, 0.035, 16]} /><meshStandardMaterial color="#f4f6f7" roughness={0.6} /></mesh>
      <Box size={[0.1, 0.12, 0.05]} pos={[0, -0.09, 0]} color="#2c3641" metal={0.3} />
      <Box size={[0.022, 0.01, 0.006]} pos={[-0.02, -0.055, 0.027]} shadow={false}>{LED('#22c55e')}</Box>
      <Box size={[0.08, 0.025, 0.025]} pos={[s * 0.07, -0.09, 0]} color="#59636e" metal={0.5} shadow={false} />
    </group>
  );
}

function Co2Sensor({ pos }) {
  return (
    <group position={pos}>
      <Box size={[0.05, 0.18, 0.13]} color="#e6ebef" />
      <Box size={[0.006, 0.05, 0.08]} pos={[-0.028, 0.03, 0]} shadow={false}>{LED('#38bdf8', 1.2)}</Box>
      {[-0.04, -0.055, -0.07].map((y) => <Box key={y} size={[0.006, 0.006, 0.09]} pos={[-0.028, y, 0]} color="#9aa6b2" shadow={false} />)}
    </group>
  );
}

// Tamamlayıcı LED büyütme lambaları: her askı hattının üstünde, çatıya tellerle asılı
function GrowLights() {
  return (
    <group>
      {RACK_X.map((x) => [-2.7, -0.9, 0.9, 2.7].map((z) => (
        <group key={`${x}${z}`} position={[x, 2.48, z]}>
          <Box size={[0.07, 0.03, 1.6]} color="#3a4450" metal={0.5} rough={0.4} />
          <Box size={[0.05, 0.006, 1.52]} pos={[0, -0.018, 0]} shadow={false}>{LED('#ffd9ee', 1.4)}</Box>
          {[-0.65, 0.65].map((dz) => <Strut key={dz} a={[0, 0.015, dz]} b={[0, yRoof(x) - 2.5, dz]} r={0.004} color="#59636e" seg={4} />)}
        </group>
      )))}
    </group>
  );
}

// Gölgeleme / ısı perdesi: saçak altında toplanmış kumaş, taşıyıcı boru ve dişli motor
function ShadeScreen() {
  return (
    <group>
      {[-0.62, 0.62].map((x) => (
        <group key={x}>
          <Strut a={[x, 2.5, -4.9]} b={[x, 2.5, 4.9]} r={0.03} color="#cfd6dc" metal={0.5} />
          <Box size={[0.12, 0.06, 9.6]} pos={[x - Math.sign(x) * 0.09, 2.49, 0]} color="#ece6d6" rough={0.95} metal={0} />
          {FRAMES_Z.map((z) => <Strut key={z} a={[x, 2.53, z]} b={[x, yRoof(x) - 0.04, z]} r={0.006} color="#8d98a4" seg={4} />)}
        </group>
      ))}
      <Box size={[0.14, 0.14, 0.2]} pos={[0.62, 2.5, -4.75]} color="#2c3641" metal={0.4} />
      <Box size={[0.1, 0.06, 0.1]} pos={[0.62, 2.6, -4.75]} color="#59636e" metal={0.4} shadow={false} />
    </group>
  );
}

// Arka uçta saksı tezgâhı: fide viyolleri, boş saksılar, sulama kabı
function PottingBench() {
  const seedlings = useMemo(() => {
    const rnd = rngf(44);
    const it = [];
    [-0.45, 0, 0.45].forEach((tx) => {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
        const sc = 0.018 + rnd() * 0.014;
        it.push({ p: [tx - 0.15 + i * 0.06, 0.93 + sc * 0.5, -4.45 - 0.1 + j * 0.066], s: [sc, sc * 1.2, sc], c: new THREE.Color().setHSL(0.27 + rnd() * 0.05, 0.55, 0.36 + rnd() * 0.1).getStyle() });
      }
    });
    return it;
  }, []);
  return (
    <group>
      <Box size={[1.4, 0.04, 0.55]} pos={[0, 0.85, -4.45]} color={WOOD} rough={0.8} tex="wood" />
      <Box size={[1.3, 0.03, 0.5]} pos={[0, 0.25, -4.45]} color={WOOD} rough={0.8} tex="wood" />
      {[-0.66, 0.66].map((x) => [-0.24, 0.24].map((dz) => <Alu key={`${x}${dz}`} size={[0.04, 0.85, 0.04]} pos={[x, 0.425, -4.45 + dz]} />))}
      {[-0.45, 0, 0.45].map((x) => <Box key={x} size={[0.38, 0.05, 0.28]} pos={[x, 0.895, -4.45]} color="#1f2933" rough={0.7} />)}
      <Inst items={seedlings}><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={0.7} /></Inst>
      {[[-0.45, 0], [-0.3, 0.1], [0.2, -0.05]].map(([x, dz], i) => (
        <mesh key={i} position={[x, 0.33, -4.45 + dz]} castShadow><cylinderGeometry args={[0.07, 0.05, 0.12, 14]} /><meshStandardMaterial color="#c0643a" roughness={0.85} /></mesh>
      ))}
      <mesh position={[0.45, 0.32, -4.45]} castShadow><cylinderGeometry args={[0.07, 0.05, 0.1, 14]} /><meshStandardMaterial color="#c0643a" roughness={0.85} /></mesh>
      <mesh position={[0.45, 0.4, -4.45]} castShadow><cylinderGeometry args={[0.07, 0.05, 0.1, 14]} /><meshStandardMaterial color="#b35a33" roughness={0.85} /></mesh>
      <group position={[0.95, 0, -4.55]}>
        <mesh position={[0, 0.12, 0]} castShadow><cylinderGeometry args={[0.09, 0.1, 0.22, 16]} /><meshStandardMaterial color="#2f8f5b" roughness={0.5} /></mesh>
        <Strut a={[0, 0.1, 0.08]} b={[0, 0.3, 0.26]} r={0.012} color="#2f8f5b" />
        <mesh position={[0, 0.27, 0]} rotation={[0, Math.PI / 2, 0]}><torusGeometry args={[0.07, 0.01, 6, 14, Math.PI]} /><meshStandardMaterial color="#2f8f5b" /></mesh>
      </group>
    </group>
  );
}

// Yan duvarda hortum makarası; hortum zemine iner
function HoseReel() {
  const G = '#2f8f3f';
  return (
    <group>
      <Box size={[0.05, 0.36, 0.08]} pos={[-2.45, 1.0, 1.6]} color="#59636e" metal={0.5} />
      <group position={[-2.37, 1.0, 1.6]} rotation={[0, Math.PI / 2, 0]}>
        {[0.1, 0.13, 0.16].map((r) => [-0.02, 0.02].map((dz) => <mesh key={`${r}${dz}`} position={[0, 0, dz]} castShadow><torusGeometry args={[r, 0.02, 8, 28]} /><meshStandardMaterial color={G} roughness={0.55} /></mesh>))}
        <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.05, 0.05, 0.09, 14]} /><meshStandardMaterial color="#cfd6dc" metalness={0.5} /></mesh>
        {[-0.05, 0.05].map((dz) => <mesh key={dz} position={[0, 0, dz]}><circleGeometry args={[0.19, 24]} /><meshStandardMaterial color="#2c3641" side={THREE.DoubleSide} /></mesh>)}
      </group>
      <Pipe pts={[[-2.37, 0.84, 1.75], [-2.3, 0.08, 1.85], [-2.0, 0.07, 2.25]]} r={0.018} color={G} />
    </group>
  );
}

function Tank({ pos }) {
  return (
    <group position={pos}>
      <RoundedBox args={[0.6, 0.85, 0.6]} radius={0.06} smoothness={4} position={[0, 0.425, 0]} castShadow receiveShadow>
        <meshStandardMaterial color="#f7f9fa" roughness={0.3} />
      </RoundedBox>
      <mesh position={[0, 0.9, 0]} castShadow><cylinderGeometry args={[0.1, 0.1, 0.06, 14]} /><meshStandardMaterial color="#c9d0d6" roughness={0.4} /></mesh>
      <Box size={[0.5, 0.015, 0.016]} pos={[0, 0.5, 0.31]} color="#dfe5e8" shadow={false} />
      <Box size={[0.5, 0.015, 0.016]} pos={[0, 0.3, 0.31]} color="#dfe5e8" shadow={false} />
      <mesh position={[0.2, 0.1, 0.33]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.04, 0.04, 0.1, 10]} /><meshStandardMaterial color="#f4f6f7" /></mesh>
      <mesh position={[0.2, 0.1, 0.4]} castShadow><boxGeometry args={[0.12, 0.05, 0.05]} /><meshStandardMaterial color="#2f6fd6" roughness={0.4} /></mesh>
    </group>
  );
}

const SUP = '#4a90e2'; // basınçlı besleme
const RET = '#cfd6dc'; // dönüş / drenaj
const FRESH = '#8cc4ff'; // emme / temiz su
const PDARK = '#1f2933';

// Küre vana (yerel z borunun yönü)
function Valve({ pos, rot = [0, 0, 0], color = SUP }) {
  return (
    <group position={pos} rotation={rot}>
      <mesh rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.055, 0.055, 0.1, 12]} /><meshStandardMaterial color={PDARK} metalness={0.4} roughness={0.5} /></mesh>
      {[-0.07, 0.07].map((z) => <mesh key={z} position={[0, 0, z]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.048, 0.048, 0.035, 12]} /><meshStandardMaterial color={color} roughness={0.4} /></mesh>)}
      <mesh position={[0, 0.07, 0]}><cylinderGeometry args={[0.012, 0.012, 0.07, 8]} /><meshStandardMaterial color="#9aa6b2" metalness={0.8} /></mesh>
      <Box size={[0.11, 0.016, 0.022]} pos={[0.04, 0.11, 0]} color="#e0483c" shadow={false} />
    </group>
  );
}

function FlowMeter({ pos }) {
  return (
    <group position={pos}>
      <Box size={[0.13, 0.12, 0.2]} pos={[0, 0, 0]} color="#2c3641" metal={0.4} />
      <mesh position={[0, 0.07, 0]}><cylinderGeometry args={[0.055, 0.055, 0.02, 16]} /><meshStandardMaterial color="#f7f9fa" /></mesh>
      <Box size={[0.006, 0.004, 0.045]} pos={[0.01, 0.083, 0.01]} rot={[0, 0.7, 0]} color="#e0483c" shadow={false} />
    </group>
  );
}

function Gauge({ pos }) {
  return (
    <group position={pos}>
      <mesh position={[0, 0.04, 0]}><cylinderGeometry args={[0.012, 0.012, 0.08, 8]} /><meshStandardMaterial color="#9aa6b2" metalness={0.8} /></mesh>
      <mesh position={[0, 0.11, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.05, 0.05, 0.025, 20]} /><meshStandardMaterial color="#e6ebef" metalness={0.6} roughness={0.3} /></mesh>
      <mesh position={[0.014, 0.11, 0]} rotation={[0, 0, Math.PI / 2]}><circleGeometry args={[0.042, 20]} /><meshStandardMaterial color="#ffffff" /></mesh>
    </group>
  );
}

function Filter({ pos }) {
  return (
    <group position={pos}>
      <mesh position={[0, 0.17, 0]} castShadow><cylinderGeometry args={[0.085, 0.085, 0.3, 16]} /><meshPhysicalMaterial color="#cfe6f2" transparent opacity={0.55} roughness={0.2} /></mesh>
      <mesh position={[0, 0.34, 0]} castShadow><cylinderGeometry args={[0.095, 0.095, 0.05, 16]} /><meshStandardMaterial color="#2c3641" /></mesh>
      <mesh position={[0, 0.02, 0]}><cylinderGeometry args={[0.09, 0.09, 0.04, 16]} /><meshStandardMaterial color="#2c3641" /></mesh>
    </group>
  );
}

function Pump({ pos }) {
  return (
    <group position={pos}>
      <Box size={[0.3, 0.035, 0.7]} pos={[0, 0.02, -0.15]} color="#9aa6b2" metal={0.6} />
      {/* motor + soğutma fanı kapağı + klemens kutusu */}
      <mesh position={[0, 0.15, -0.28]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.1, 0.1, 0.34, 20]} /><meshStandardMaterial color="#2f8fa8" metalness={0.4} roughness={0.4} /></mesh>
      {[-0.35, -0.2, -0.05].map((z) => <mesh key={z} position={[0, 0.15, z - 0.05]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.1, 0.006, 6, 20]} /><meshStandardMaterial color="#1f6f85" /></mesh>)}
      <mesh position={[0, 0.15, -0.5]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.085, 0.085, 0.07, 16]} /><meshStandardMaterial color="#1f2933" /></mesh>
      <Box size={[0.1, 0.07, 0.1]} pos={[0, 0.27, -0.25]} color="#2c3641" />
      {/* salyangoz gövde */}
      <mesh position={[0, 0.15, 0.0]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.13, 0.13, 0.1, 20]} /><meshStandardMaterial color="#e6ebef" metalness={0.3} roughness={0.35} /></mesh>
      <mesh position={[0, 0.24, 0.0]}><cylinderGeometry args={[0.04, 0.04, 0.1, 10]} /><meshStandardMaterial color="#e6ebef" /></mesh>
      <Gauge pos={[0.05, 0.28, 0.0]} />
    </group>
  );
}

function Plumbing() {
  const arrows = useMemo(() => {
    const a = [];
    [-1.4, -0.6, 0.6, 1.4].forEach((x) => a.push({ p: [x, 0.22, 3.9], r: [0, 0, -Math.PI / 2], c: '#ffffff' }));
    [1.2, 0.2, -0.8].forEach((x) => a.push({ p: [x, 0.19, -3.9], r: [0, 0, Math.PI / 2], c: '#6b7682' }));
    [-3.0, -1.8, -0.6, 0.6, 1.8, 3.0].forEach((z) => a.push({ p: [-2.38, 0.2, z], r: [Math.PI / 2, 0, 0], c: '#6b7682' }));
    [1.9, 0.9, -0.2].forEach((x) => a.push({ p: [x, 0.17, 4.72], r: [0, 0, Math.PI / 2], c: '#ffffff' }));
    return a;
  }, []);
  const clips = useMemo(() => {
    const c = [];
    for (let z = -3.4; z <= 3.5; z += 0.8) c.push({ p: [-2.38, 0.09, z] });
    [-1.6, -0.3, 0.9, 1.6].forEach((x) => c.push({ p: [x, 0.09, 3.9] }, { p: [x, 0.09, -3.9] }));
    return c;
  }, []);
  const rackX = [-1.95, -1.15, 1.15, 1.95];
  return (
    <group>
      <Tank pos={[1.45, 0, 4.35]} />
      <Tank pos={[2.1, 0, 4.35]} />
      <Tank pos={[-1.75, 0, 4.35]} />

      {/* emme manifoldu (tank çıkışları) */}
      <Pipe pts={[[2.3, 0.1, 4.72], [-1.0, 0.1, 4.72]]} r={0.045} color={FRESH} />
      {[1.65, 2.3, -1.55].map((x) => <Strut key={x} a={[x, 0.1, 4.68]} b={[x, 0.1, 4.72]} r={0.04} color={FRESH} />)}
      <Valve pos={[0.55, 0.1, 4.72]} rot={[0, Math.PI / 2, 0]} color={FRESH} />
      <Valve pos={[1.65 + 0.35, 0.1, 4.72]} rot={[0, Math.PI / 2, 0]} color={FRESH} />
      <Box size={[0.8, 0.045, 0.24]} pos={[0.1, 0.03, 4.72]} color="#59636e" rough={0.8} shadow={false} />

      {/* pompa istasyonu */}
      <Pump pos={[-1.0, 0, 4.5]} />
      <Strut a={[-1.0, 0.1, 4.72]} b={[-1.0, 0.15, 4.57]} r={0.04} color={FRESH} />
      <Filter pos={[-0.6, 0, 4.25]} />
      <Pipe pts={[[-1.0, 0.3, 4.5], [-1.0, 0.3, 4.3], [-0.6, 0.3, 4.3]]} r={0.035} color={SUP} />
      <Strut a={[-0.6, 0.2, 4.3]} b={[-0.6, 0.3, 4.3]} r={0.035} color={SUP} />
      <Pipe pts={[[-0.6, 0.3, 4.3], [-0.6, 0.3, 3.9], [-0.6, 0.14, 3.9]]} r={0.035} color={SUP} />

      {/* besleme ana hattı (mavi) */}
      <Pipe pts={[[-1.95, 0.14, 3.9], [1.95, 0.14, 3.9]]} r={0.042} color={SUP} />
      <FlowMeter pos={[0.1, 0.14, 3.9]} />
      <Gauge pos={[-0.3, 0.17, 3.9]} />
      {rackX.map((x) => (
        <group key={x}>
          <Valve pos={[x, 0.36, 3.9]} rot={[Math.PI / 2, 0, 0]} />
          <mesh position={[x, 0.14, 3.9]}><sphereGeometry args={[0.058, 12, 10]} /><meshStandardMaterial color={SUP} /></mesh>
        </group>
      ))}
      <Box size={[0.8, 0.05, 0.24]} pos={[0.1, 0.045, 3.9]} color="#59636e" rough={0.8} shadow={false} />

      {/* dönüş hattı (gri): arka başlık + sol duvar boyunca tanka */}
      <Pipe pts={[[1.95, 0.14, -3.9], [-2.38, 0.14, -3.9], [-2.38, 0.14, 4.35], [-2.38, 0.7, 4.35], [-2.05, 0.7, 4.35]]} r={0.045} color={RET} />
      {rackX.map((x) => <mesh key={x} position={[x, 0.14, -3.9]}><sphereGeometry args={[0.058, 12, 10]} /><meshStandardMaterial color={RET} /></mesh>)}
      <Valve pos={[-2.38, 0.14, 2.6]} rot={[0, 0, 0]} color={RET} />
      <Valve pos={[-2.38, 0.14, -2.0]} rot={[0, 0, 0]} color={RET} />

      {/* dış su deposundan taze su girişi */}
      <Pipe pts={[[-3.4, 0.15, -3.8], [-2.38, 0.15, -3.8]]} r={0.04} color={FRESH} />
      <Valve pos={[-2.9, 0.15, -3.8]} rot={[0, Math.PI / 2, 0]} color={FRESH} />
      <mesh position={[-2.38, 0.15, -3.8]}><sphereGeometry args={[0.05, 12, 10]} /><meshStandardMaterial color={FRESH} /></mesh>

      <Inst items={arrows}><coneGeometry args={[0.035, 0.09, 8]} /><meshStandardMaterial roughness={0.5} /></Inst>
      <Inst items={clips}><boxGeometry args={[0.1, 0.018, 0.08]} /><meshStandardMaterial color="#2c3641" roughness={0.6} /></Inst>
    </group>
  );
}

/* ---------- çevre düzenlemesi ---------- */
const WOOD = '#c99d66';
const inRect = (x, z, cx, cz, hw, hl) => Math.abs(x - cx) < hw && Math.abs(z - cz) < hl;
// Ada: x -36..18, z -23..23. Sera sağda (orijin), solda enerji sahası (türbin sırtı, GES, batarya deposu).
// Model dışarıda +ISLAND_CX kaydırılır: ada ekranda ortalanır, sera sağa düşer.
const XMIN = -36; const XMAX = 18; const ZMIN = -23; const ZMAX = 23;
const ISLAND_W = XMAX - XMIN;
const ISLAND_L = ZMAX - ZMIN;
const ISLAND_CX = (XMIN + XMAX) / 2;
export const GREENHOUSE_X = -ISLAND_CX;
const rx = (rnd, pad = 0) => XMIN + pad + rnd() * (ISLAND_W - 2 * pad);
const rz = (rnd, pad = 0) => ZMIN + pad + rnd() * (ISLAND_L - 2 * pad);
// Enerji sahası yerleşimi
const TURBINES = [[-31, -12.5, 1, 0.3], [-25.5, -17.5, 1.1, 1.9], [-19.5, -13, 0.95, 4.1], [-33, -19.5, 0.9, 2.7]];
const SOLAR_ROWS = [12.4, 14.0, 15.6, 17.2, 18.8, 20.4];
const SOLAR_X = [-32.6, -15.4];
const STORE = [-24, -2]; // batarya deposu merkezi
const ROAD_X = -21; // depoya giden yol
const FREE = [
  [-7, 17, 5.3, 4.9], [5.8, 17, 4.3, 4.9],
  [-24, 16.4, 9.4, 4.9], [-24, -2, 6.4, 4.0], // GES, depo
  [0, 0, 4.0, 6.4], [0, 7.2, 1.0, 1.6], [-5.0, 0, 0.9, 3.2], [5.0, -3.2, 1.0, 1.2], [-4.8, -3.8, 0.9, 0.9], // sera, giriş, panel, kulübe, depo
  [0, 10, 0.8, 2.0], [1.45, 10.1, 7.1, 0.5], [8, 7.55, 0.5, 2.3], [8, 2.2, 1.8, 3.0], // yollar, bahçe
  [-7.4, 8.0, 2.1, 1.6], [5.6, 7.4, 0.45, 0.45], [9.1, -8.2, 1.1, 0.6], [-8.6, -1.3, 0.5, 1.0], [8.6, -5.6, 0.7, 0.6], // gölet, istasyon, kompost, kovan, palet
];
// Servis yolu depo girişinde ve güneş santralinde tali yollara ayrılır.
const TURN = [-12.65, 9.86];
const ACCESS = [[[XMIN, 6.4], [-29, 6.4], [-23, 5.6], [-19.6, 5.9], [-16.6, 8.2], [-14, 9.6], [-12, 10]], 1.95];
// [noktalar (x,z), genişlik, kapalı mı, yalnız araziye boya]
const ROADS = [
  ACCESS,
  [[[-20.1, 5.8], [-20.75, 3.9], [ROAD_X, 1.8]], 1.48],
  [[[-12.1, 10], [-9.8, 10.3], [-5.4, 10.1]], 1.0],
  [[[-12.6, 10.0], [-13.7, 10.8], [-14.6, 11.3]], 1.0], // ana yoldan GES'e
  [[[-33.5, 11.3], [-24, 11.2], [-14.5, 11.4], [-14.3, 16.4], [-14.5, 21.4], [-24, 21.6], [-33.6, 21.4], [-33.8, 16.4]], 0.9, true], // GES servis yolu
  [[[-20.7, 3.5], [-16.9, 0.8], [-15.8, -2.8], [-17.6, -8], [-18.6, -12], [-21.5, -15.2], [-24.4, -16.6], [-27.8, -15.2], [-30, -13.4], [-31.8, -15.8], [-32.2, -18.6]], 0.8, false, true], // türbin patikası: şerit değil, araziye boyanır (yamaçla kesintisiz)
];
const PYLONS = [[-14.5, -5.5], [-13, -10.5], [-12, -15.5], [-11.5, -20.8]];
const roadCurve = ([pts, , closed]) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), !!closed, 'centripetal');
// Yol maskesi (0,25 m ızgara): ağaç, çim tutamı ve çalılar yolların üstüne düşmesin
const MASK_RES = 0.25;
// Yol maskesi + kenara uzaklık ızgarası: m → yola bir şey konmasın; d → arazi rengine yol boyanır (yumuşak kenar)
const roadMask = (() => {
  const nx = Math.ceil(ISLAND_W / MASK_RES) + 1; const nz = Math.ceil(ISLAND_L / MASK_RES) + 1;
  const m = new Uint8Array(nx * nz); const d = new Float32Array(nx * nz).fill(9);
  ROADS.forEach((r) => {
    const c = roadCurve(r); const n = Math.ceil(c.getLength() * 6); const hw = r[1] / 2; const rad = hw + 0.5;
    for (let i = 0; i <= n; i++) {
      const p = c.getPointAt(i / n);
      for (let gx = Math.max(0, Math.floor((p.x - rad - XMIN) / MASK_RES)); gx <= Math.min(nx - 1, (p.x + rad - XMIN) / MASK_RES); gx++) {
        for (let gz = Math.max(0, Math.floor((p.z - rad - ZMIN) / MASK_RES)); gz <= Math.min(nz - 1, (p.z + rad - ZMIN) / MASK_RES); gz++) {
          const e = Math.hypot(XMIN + gx * MASK_RES - p.x, ZMIN + gz * MASK_RES - p.z) - hw; const k = gz * nx + gx;
          if (e < d[k]) d[k] = e;
          if (e < 0.35) m[k] = 1;
        }
      }
    }
  });
  return { m, d, nx, nz };
})();
const onRoad = (x, z) => roadMask.m[Math.round((z - ZMIN) / MASK_RES) * roadMask.nx + Math.round((x - XMIN) / MASK_RES)] === 1;
// yol kenarına işaretli uzaklık (içeride negatif), çift doğrusal örnekleme
function roadDist(x, z) {
  const { d, nx, nz } = roadMask;
  const fx = Math.min(nx - 1.001, Math.max(0, (x - XMIN) / MASK_RES)); const fz = Math.min(nz - 1.001, Math.max(0, (z - ZMIN) / MASK_RES));
  const x0 = Math.floor(fx); const z0 = Math.floor(fz); const tx = fx - x0; const tz = fz - z0;
  const at = (i, j) => d[j * nx + i];
  return (at(x0, z0) * (1 - tx) + at(x0 + 1, z0) * tx) * (1 - tz) + (at(x0, z0 + 1) * (1 - tx) + at(x0 + 1, z0 + 1) * tx) * tz;
}
const lawnFree = (x, z) => Math.hypot(x - TURN[0], z - TURN[1]) > 2.15 && !onRoad(x, z) && !FREE.some(([cx, cz, hw, hl]) => inRect(x, z, cx, cz, hw, hl));

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Eliptik etekler yarıçapın sonunda sıfır eğimle ovaya bağlanır.
function hill(x, z, rx, rz, height) {
  const t = Math.max(0, 1 - (x / rx) ** 2 - (z / rz) ** 2);
  return height * t * t;
}

function relief(x, z) {
  const edge = Math.min(XMAX - x, x - XMIN, ZMAX - z, z - ZMIN);
  if (edge <= 0.25) return 0;
  // İki geniş sırtın arasında enerji hattına ve patikaya açık bir vadi bırak.
  const wind = hill(x + 26, z + 15, 16, 12, 3.6)
    + hill(x + 31, z + 12, 8, 9, 0.85);
  const range = hill(x - 2, z + 17, 20, 11, 2.6)
    + hill(x + 6, z + 16, 9, 8, 1.7)
    + hill(x - 8, z + 16, 10, 9, 2.5);
  const forest = hill(x - 14, z + 7, 7, 16, 2.25)
    + hill(x - 14, z - 8, 6, 14, 1.8);
  const h = wind + range + forest;
  if (!h) return 0;

  let mask = sstep(0.25, 4.5, edge);
  for (const [cx, cz, hw, hl] of FREE) {
    const d = Math.max(Math.abs(x - cx) - hw, Math.abs(z - cz) - hl);
    if (d <= 0.15) return 0;
    mask = Math.min(mask, sstep(0.15, 3.6, d));
  }
  return mask * h * (1 + 0.06 * Math.sin(0.4 * x + 0.3 * z));
}

// Türbin ve direk temellerini düzleştir, kenarları yamaca yumuşakça bağla.
const foundations = [...TURBINES, ...PYLONS].map(([x, z]) => [x, z, relief(x, z)]);
function groundY(x, z) {
  const h = relief(x, z);
  for (const [cx, cz, level] of foundations) {
    const d2 = (x - cx) ** 2 + (z - cz) ** 2;
    if (d2 < 4) return level + (h - level) * sstep(0.95, 2, Math.sqrt(d2));
  }
  return h;
}
// Eğimde gövde/taban havada kalmasın: tepedeyse biraz göm
const plantY = (x, z) => { const g = groundY(x, z); return g > 0.02 ? g - 0.1 : 0; };

// Pişmiş ortam gölgesi (AO) ızgarası: ağaç, çalı ve yapıların dibinde çim koyulaşır (postprocess olmadan, çalışma maliyeti yok)
const AO_RES = 0.25;
function aoGrid() {
  const nx = Math.ceil(ISLAND_W / AO_RES) + 1; const nz = Math.ceil(ISLAND_L / AO_RES) + 1;
  const g = new Float32Array(nx * nz);
  const stamp = (x, z, R, k) => {
    for (let gx = Math.floor((x - R - XMIN) / AO_RES); gx <= (x + R - XMIN) / AO_RES; gx++) for (let gz = Math.floor((z - R - ZMIN) / AO_RES); gz <= (z + R - ZMIN) / AO_RES; gz++) {
      if (gx < 0 || gz < 0 || gx >= nx || gz >= nz) continue;
      const d = Math.hypot(XMIN + gx * AO_RES - x, ZMIN + gz * AO_RES - z);
      if (d < R) g[gz * nx + gx] += k * (1 - d / R) ** 2;
    }
  };
  const rect = (cx, cz, hw, hl, m, k) => { for (let x = cx - hw; x <= cx + hw; x += 0.5) for (let z = cz - hl; z <= cz + hl; z += 0.5) if (Math.abs(x - cx) > hw - 0.6 || Math.abs(z - cz) > hl - 0.6) stamp(x, z, m, k); };
  getTrees().ao.forEach(([x, z, R, k]) => stamp(x, z, R, k));
  rect(0, 0, 3.9, 6.2, 1.4, 0.06); // sera apronu çevresi
  rect(STORE[0], STORE[1], 5.9, 3.6, 1.0, 0.05); // depo sahası
  TURBINES.forEach(([x, z]) => stamp(x, z, 1.6, 0.3));
  PYLONS.forEach(([x, z]) => stamp(x, z, 1.2, 0.25));
  return { g, nx };
}
const aoAt = ({ g, nx }, x, z) => Math.min(0.42, g[Math.round((z - ZMIN) / AO_RES) * nx + Math.round((x - XMIN) / AO_RES)] || 0);

function Terrain() {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(ISLAND_W - 0.04, ISLAND_L - 0.04, 252, 216);
    g.rotateX(-Math.PI / 2);
    g.translate(ISLAND_CX, 0, 0);
    const p = g.attributes.position;
    const uv = g.attributes.uv; const tile = TEX_SPEC.grass.tile;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / tile, p.getZ(i) / tile); // çim dokusu adadaki ölçekle aynı
    const col = new Float32Array(p.count * 3);
    // yamaçta koyu zeytin, tepede kuru açık çim; düşük frekanslı lekelerle tekdüzelik kırılır
    const base = new THREE.Color('#79a953'); const top = new THREE.Color('#a8bd61'); const dark = new THREE.Color('#327048'); const c = new THREE.Color();
    const stone = new THREE.Color('#716f67');
    const ao = aoGrid();
    const gravel = new THREE.Color('#bfb7a3'); const dirt = new THREE.Color('#7d6f55');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i); const z = p.getZ(i);
      const h = groundY(x, z);
      p.setY(i, h + 0.012); // düz çimin de üstünde: renk lekeleri adanın her yerinde görünür
      // iki ölçekte düzensiz lekeler (yuvarlak leke yerine): koyu nemli çim + kuru açık çim
      const blot = 0.5 + 0.5 * Math.sin(x * 0.9 + Math.cos(z * 0.7) * 2) * Math.cos(z * 1.1 - x * 0.3);
      const fine = 0.5 + 0.5 * Math.sin(x * 2.7 + Math.sin(z * 2.1) * 1.5) * Math.sin(z * 3.1 + x * 0.8);
      const dry = Math.max(0, Math.sin(x * 0.31 + 2) * Math.cos(z * 0.27 - 1) - 0.55) * 1.6;
      c.copy(base).lerp(dark, blot * 0.25 + fine * 0.10).lerp(top, Math.min(1, Math.min(1, h / 4.5) * 0.7 + dry));
      const west = groundY(x - 0.6, z), east = groundY(x + 0.6, z);
      const north = groundY(x, z - 0.6), south = groundY(x, z + 0.6);
      const slope = Math.hypot(east - west, south - north) / 1.2;
      c.lerp(stone, sstep(0.85, 1.4, slope) * (0.36 + 0.42 * blot));
      const rd = roadDist(x, z);
      if (rd < 0.4) c.lerp(dirt, sstep(0.4, 0.05, rd) * 0.75).lerp(gravel, sstep(0.08, -0.12, rd));
      const cav = (west + east + north + south) / 4 - h;
      c.multiplyScalar(Math.max(0.55, 1 - aoAt(ao, x, z) - Math.max(-0.08, Math.min(0.25, cav * 2.2)))).toArray(col, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <group userData={{ dynamic: true }}>{/* tek parça zaten; Bake'in renk niteliğini silmemesi için birleştirmeye girmez */}
      <mesh geometry={geo} castShadow receiveShadow><meshStandardMaterial vertexColors roughness={0.95} {...surfProps('grass')} /></mesh>
    </group>
  );
}

function useSignTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#f7f9fa'; g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#22c55e'; g.fillRect(0, 0, 256, 22);
    g.fillStyle = '#1e293b'; g.font = 'bold 46px sans-serif'; g.fillText('VALLERY', 18, 80);
    g.fillStyle = '#64748b'; g.font = '24px sans-serif'; g.fillText('Greenhouse', 20, 112);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
}

function useSolarTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#102f50'; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#80b7cc'; g.lineWidth = 2;
    for (let i = 0; i <= 6; i++) {
      g.beginPath(); g.moveTo(i * 42.6, 0); g.lineTo(i * 42.6, 256); g.stroke();
      g.beginPath(); g.moveTo(0, i * 42.6); g.lineTo(256, i * 42.6); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
}

// Tek ağaç: gövde + çok sayıda küçük, köşeli yaprak kümesi (düzgün küre yerine düzensiz taç). out'a instance ekler.
function addTree(rnd, x, z, sc, out, conifer = rnd() < 0.35) {
  const gy = plantY(x, z);
  out.trunks.push({ p: [x, 0.45 * sc + gy, z], s: [sc, sc, sc], r: [(rnd() - 0.5) * 0.12, rnd() * 6, (rnd() - 0.5) * 0.12] });
  if (conifer) {
    const hue = 0.345 + rnd() * 0.055;
    for (let k = 0; k < 5; k++) out.cones.push({ p: [x, (0.75 + k * 0.3) * sc + gy, z], s: [sc * (0.62 - k * 0.11), sc * 0.84, sc * (0.62 - k * 0.11)], r: [0, rnd() * 6, 0], c: new THREE.Color().setHSL(hue, 0.61, 0.045 + k * 0.017 + rnd() * 0.03).getStyle() });
  } else {
    const hue = 0.215 + rnd() * 0.105;
    const n = 7 + Math.floor(rnd() * 5);
    for (let k = 0; k < n; k++) {
      const a = rnd() * 6.28; const rr = (0.12 + rnd() * 0.36) * sc; const s = (0.26 + rnd() * 0.18) * sc;
      const y = (1.0 + rnd() * 0.75 - rr * 0.4) * sc + gy;
      out.crowns.push({ p: [x + Math.cos(a) * rr, y, z + Math.sin(a) * rr], s: [s, s * (0.8 + rnd() * 0.3), s], r: [rnd() * 6, rnd() * 6, 0], c: new THREE.Color().setHSL(hue + (rnd() - 0.5) * 0.03, 0.62, 0.055 + Math.max(0, (y - gy) / sc - 1) * 0.1 + rnd() * 0.06).getStyle() });
    }
  }
  if (gy === 0) out.shadows.push({ p: [x + 0.4 * sc, 0.016, z + 0.3 * sc], r: [-Math.PI / 2, 0, 0], s: [2.2 * sc, 2.2 * sc, 1] });
}

function GroundSolar({ tex }) {
  const leg = (x, z, top) => <Strut a={[x, -0.85, z]} b={[x, top, z]} r={0.025} color="#9aa6b2" metal={0.6} />;
  return (
    <group position={[-5.1, 0, 0]}>
      {[-2.2, 0, 2.2].map((z) => (
        <group key={z} position={[0, 0.85, z]}>
          <group rotation={[0, 0, -0.5]}>
            <Box size={[1.5, 0.05, 1.8]} color="#c8d3de" metal={0.6} />
            <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[1.4, 1.7]} /><meshStandardMaterial map={tex} metalness={0.5} roughness={0.25} /></mesh>
          </group>
          {leg(-0.55, -0.7, 0.2)}
          {leg(-0.55, 0.7, 0.2)}
          {leg(0.5, -0.7, -0.2)}
          {leg(0.5, 0.7, -0.2)}
        </group>
      ))}
    </group>
  );
}

function Shed() {
  return (
    <group position={[5.0, 0, -3.2]}>
      <RoundedBox args={[1.4, 1.3, 1.9]} radius={0.04} position={[0, 0.65, 0]} castShadow receiveShadow><meshStandardMaterial color="#bf7845" roughness={0.82} {...surfProps("wood")} /></RoundedBox>
      <Box size={[1.7, 0.08, 2.2]} pos={[0, 1.34, 0]} color={TRIM} metal={0.3} />
      {Array.from({ length: 9 }, (_, i) => (
        <Box key={i} size={[0.035, 0.035, 2.19]} pos={[(i - 4) * 0.2, 1.39, 0]} color="#438379" />
      ))}
      {[-0.67, 0.67].map(x => <Box key={x} size={[0.1, 1.3, 0.1]} pos={[x, 0.65, 0.93]} color={ALU} />)}
      <Box size={[0.91, 0.54, 0.07]} pos={[0, 0.81, 0.96]} color={ALU} />
      {[-0.2, 0.2].map(x => <Box key={x} size={[0.35, 0.43, 0.04]} pos={[x, 0.81, 1]} color="#254e59" />)}
      <Box size={[1, 0.07, 0.2]} pos={[0, 0.52, 1]} color={TRIM} />
      <Box size={[0.03, 1.0, 0.62]} pos={[-0.71, 0.55, 0.35]} color="#cfd6dc" />
      <Box size={[0.04, 0.2, 0.03]} pos={[-0.73, 0.55, 0.6]} color="#59636e" />
      {[0, 1, 2, 3].map((i) => <Box key={i} size={[0.03, 0.03, 0.5]} pos={[-0.71, 1.05 + i * 0.05, -0.55]} color="#aab5c0" shadow={false} />)}
      <Box size={[0.3, 0.45, 0.5]} pos={[0.85, 0.3, -0.4]} color="#d9dfe4" />
      <mesh position={[0.99, 0.3, -0.4]} rotation={[0, Math.PI / 2, 0]}><circleGeometry args={[0.15, 18]} /><meshStandardMaterial color="#59636e" /></mesh>
    </group>
  );
}

function WaterTank() {
  return (
    <group position={[-4.8, 0, -3.8]}>
      <mesh position={[0, 1.0, 0]} castShadow receiveShadow><cylinderGeometry args={[0.65, 0.65, 2.0, 24]} /><meshStandardMaterial color="#f1f5f8" roughness={0.35} /></mesh>
      {[0.3, 0.9, 1.5].map((y) => <mesh key={y} position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.66, 0.025, 6, 32]} /><meshStandardMaterial color="#d3dbe1" /></mesh>)}
      <mesh position={[0, 2.0, 0]} scale={[1, 0.42, 1]} castShadow><sphereGeometry args={[0.65, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color="#dbe3e8" roughness={0.4} /></mesh>
      <Box size={[0.08, 1.0, 0.06]} pos={[0.62, 1.0, 0]} color="#8fd0ff" shadow={false} />
      <Pipe pts={[[0.4, 0.15, 0], [1.4, 0.15, 0]]} r={0.04} />
    </group>
  );
}

function RainBarrel() {
  return (
    <group>
      <mesh position={[3.1, 0.4, -4.75]} castShadow><cylinderGeometry args={[0.3, 0.27, 0.8, 18]} /><meshStandardMaterial color="#2f6fd0" roughness={0.5} /></mesh>
      <mesh position={[3.1, 0.82, -4.75]}><cylinderGeometry args={[0.31, 0.31, 0.04, 18]} /><meshStandardMaterial color="#2f64ad" /></mesh>
      {[0.2, 0.55].map((y) => <mesh key={y} position={[3.1, y, -4.75]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.285, 0.015, 6, 24]} /><meshStandardMaterial color="#2f64ad" /></mesh>)}
      <Pipe pts={[[2.82, H - 0.1, -4.75], [2.82, 1.0, -4.75], [3.05, 0.88, -4.75]]} r={0.035} color="#cfd6dc" />
    </group>
  );
}

// Ağaçlar: sağda ve sağ arkada sık orman, enerji sahasında ve önde seyrek ağaç grupları; bahçe ağaçları (ORCHARD) da burada.
// Hepsi instanced: birkaç çizim komutu.
let _trees = null;
function getTrees() {
  if (_trees) return _trees;
  {
    const rnd = rngf(91);
    const out = { trunks: [], crowns: [], cones: [], shadows: [], ao: [], bushes: [] };
    const pts = [];
    for (let i = 0; i < 32000 && pts.length < 650; i++) {
      const x = rx(rnd, 0.5); const z = rz(rnd, 0.5);
      const height = groundY(x, z);
      const grove = Math.sin(0.56 * x + Math.cos(z * 0.42)) + Math.cos(0.61 * z - 0.22 * x);
      const dense = (x > 10.8 || (z < -12 && x > -13) || (z < -7 && x < -17 && grove > 0.8));
      const inYard = Math.abs(x) < 10.5 && Math.abs(z) < 11.5;
      // Ağaçları kümeler halinde yerleştir, sırtlarda çayır açıklıkları bırak.
      if (inYard || (dense ? grove < -1.35 : grove < 0.45 || rnd() > 0.09)) continue;
      if (height > 0 && Math.hypot(
        groundY(x + 0.5, z) - groundY(x - 0.5, z),
        groundY(x, z + 0.5) - groundY(x, z - 0.5)
      ) > 1.15) continue;
      if (!lawnFree(x, z) || TURBINES.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < 2.2) || PYLONS.some(([px, pz]) => Math.hypot(px - x, pz - z) < 1.6)) continue;
      if (pts.some(([px, pz]) => Math.hypot(px - x, pz - z) < (dense ? 0.8 : 1.1)) || ORCHARD.some(([ox, oz]) => Math.hypot(ox - x, oz - z) < 1.4)) continue;
      pts.push([x, z]);
      if (!dense && rnd() < 0.55) {
        // açık alanda alçak çalı kümesi (referanstaki gibi yamaçlara serpiştirilmiş koyu çalılar)
        const gy = plantY(x, z); const hue = 0.2 + rnd() * 0.07; const n = 3 + Math.floor(rnd() * 4);
        for (let k = 0; k < n; k++) {
          const s = 0.18 + rnd() * 0.2;
          out.bushes.push({ p: [x + (rnd() - 0.5) * 0.7, gy + s * 0.45, z + (rnd() - 0.5) * 0.7], s: [s, s * 0.8, s], r: [rnd() * 6, rnd() * 6, 0], c: new THREE.Color().setHSL(hue, 0.45, 0.13 + rnd() * 0.07).getStyle() });
        }
        out.ao.push([x, z, 0.7, 0.35]);
        continue;
      }
      addTree(rnd, x, z, 0.53 + rnd() * 0.72, out, rnd() < (height > 1.5 ? 0.79 : 0.35));
    }
    ORCHARD.forEach(([x, z, s]) => addTree(rnd, x, z, s * 1.55, out, false));
    [[-5.0, -6.4, 1.15], [4.6, -6.6, 0.95], [-5.5, 6.2, 0.8]].forEach(([x, z, s]) => addTree(rnd, x, z, s * 1.6, out, false));
    out.trunks.forEach(({ p: [x, , z], s: [sc] }) => out.ao.push([x, z, 1.3 * sc, 0.5]));
    return (_trees = out);
  }
}
function Woodland({ tex }) {
  const d = getTrees();
  return (
    <group>
      <Inst items={d.trunks}><cylinderGeometry args={[0.06, 0.11, 0.9, 6]} /><meshStandardMaterial color="#5e4632" roughness={0.95} /></Inst>
      <Inst items={d.crowns}><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={0.9} flatShading /></Inst>
      <Inst items={d.bushes}><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial roughness={0.95} flatShading /></Inst>
      <Inst items={d.cones}><coneGeometry args={[1, 1, 7]} /><meshStandardMaterial roughness={0.85} flatShading /></Inst>
      <Inst items={d.shadows}><planeGeometry args={[1, 1]} /><meshBasicMaterial map={tex} transparent opacity={0.45} depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} /></Inst>
    </group>
  );
}

/* ---------- enerji sahası ---------- */
const TOWER = '#eef1f3';
// Rüzgar türbini: konik kule, nasel, dönen üç kanat (rotor Bake dışında kalır)
function Turbine({ x, z, s = 1, phase = 0 }) {
  const rotor = useRef();
  useFrame((_, dt) => { if (rotor.current) rotor.current.rotation.z -= dt * 0.8; });
  const ht = 10 * s;
  return (
    <group position={[x, groundY(x, z) - 0.06, z]} rotation={[0, 0.55, 0]}>
      <mesh position={[0, -0.45, 0]} receiveShadow><cylinderGeometry args={[0.7 * s, 0.78 * s, 1.2, 18]} /><meshStandardMaterial color="#c9ccc8" roughness={0.9} {...surfProps('concrete')} /></mesh>
      <mesh position={[0, ht / 2, 0]} castShadow receiveShadow><cylinderGeometry args={[0.13 * s, 0.32 * s, ht, 20]} /><meshStandardMaterial color={TOWER} roughness={0.42} /></mesh>
      <mesh position={[0, 0.6, 0.3 * s]}><boxGeometry args={[0.18 * s, 0.4, 0.04]} /><meshStandardMaterial color="#9aa4ad" roughness={0.6} /></mesh>
      <RoundedBox args={[0.46 * s, 0.44 * s, 1.35 * s]} radius={0.08 * s} position={[0, ht + 0.12 * s, -0.2 * s]} castShadow><meshStandardMaterial color={TOWER} roughness={0.42} /></RoundedBox>
      <group userData={{ dynamic: true }} position={[0, ht + 0.12 * s, 0.52 * s]}>
        <group ref={rotor} rotation={[0, 0, phase]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} castShadow><coneGeometry args={[0.17 * s, 0.42 * s, 16]} /><meshStandardMaterial color={TOWER} roughness={0.4} /></mesh>
          {[0, 1, 2].map((k) => (
            <group key={k} rotation={[0, 0, (k * Math.PI * 2) / 3]}>
              <mesh position={[0, 2.45 * s, 0]} rotation={[0, 0.25, 0]} scale={[1, 1, 0.28]} castShadow>
                <cylinderGeometry args={[0.04 * s, 0.17 * s, 4.6 * s, 6]} /><meshStandardMaterial color={TOWER} roughness={0.4} />
              </mesh>
            </group>
          ))}
        </group>
      </group>
    </group>
  );
}

// Arazi tipi GES: eğik panel sıraları, arka/ön ayaklar, sıra kirişi
function SolarField({ tex }) {
  const d = useMemo(() => {
    const panels = []; const posts = []; const beams = [];
    SOLAR_ROWS.forEach((z) => {
      let i = 0;
      for (let x = SOLAR_X[0]; x <= SOLAR_X[1] + 1e-6; x += 1.08, i++) {
        panels.push({ p: [x, 0.62, z], r: [0.5, 0, 0] });
        if (i % 2 === 0) {
          posts.push({ p: [x, 0.45, z - 0.45], s: [1, 0.9, 1] });
          posts.push({ p: [x, 0.17, z + 0.45], s: [1, 0.34, 1] });
        }
      }
      beams.push({ p: [(SOLAR_X[0] + SOLAR_X[1]) / 2, 0.58, z], s: [SOLAR_X[1] - SOLAR_X[0] + 1, 1, 1] });
    });
    return { panels, posts, beams };
  }, []);
  return (
    <group>
      <Inst items={d.panels}><boxGeometry args={[1.04, 0.035, 1.3]} /><meshStandardMaterial map={tex} metalness={0.55} roughness={0.28} /></Inst>
      <Inst items={d.posts}><boxGeometry args={[0.05, 1, 0.05]} /><meshStandardMaterial color="#9aa6b2" metalness={0.6} roughness={0.4} /></Inst>
      <Inst items={d.beams}><boxGeometry args={[1, 0.05, 0.06]} /><meshStandardMaterial color="#8792a0" metalness={0.6} roughness={0.4} /></Inst>
      {/* panel altı çakıl şeritleri */}
      {SOLAR_ROWS.map((z) => <Box key={z} size={[SOLAR_X[1] - SOLAR_X[0] + 1.4, 0.03, 0.9]} pos={[(SOLAR_X[0] + SOLAR_X[1]) / 2, 0.0, z + 0.1]} color="#b9b4a6" rough={1} shadow={false} tex="gravel" />)}
    </group>
  );
}

// Batarya deposu: beton saha, iki sıra konteyner, trafo, çit (yol tarafında kapı boşluğu)
function Storage() {
  const [cx, cz] = STORE;
  const fence = useMemo(() => {
    const posts = []; const rails = [];
    const hw = 6; const hl = 3.7; const gate = [ROAD_X - cx - 0.9, ROAD_X - cx + 0.9];
    for (let x = -hw; x <= hw + 1e-6; x += 1) {
      posts.push({ p: [x, 0.45, -hl] });
      if (x < gate[0] || x > gate[1]) posts.push({ p: [x, 0.45, hl] });
    }
    for (let z = -hl + 1; z < hl; z += 1) { posts.push({ p: [-hw, 0.45, z] }); posts.push({ p: [hw, 0.45, z] }); }
    [0.85, 0.45].forEach((y) => {
      rails.push({ p: [0, y, -hl], s: [hw * 2, 1, 1] });
      rails.push({ p: [-hw, y, 0], s: [hl * 2, 1, 1], r: [0, Math.PI / 2, 0] });
      rails.push({ p: [hw, y, 0], s: [hl * 2, 1, 1], r: [0, Math.PI / 2, 0] });
      rails.push({ p: [(gate[0] - hw) / 2, y, hl], s: [gate[0] + hw, 1, 1] });
      rails.push({ p: [(gate[1] + hw) / 2, y, hl], s: [hw - gate[1], 1, 1] });
    });
    return { posts, rails };
  }, [cx]);
  return (
    <group position={[cx, 0, cz]}>
      <Box size={[11.6, 0.06, 7.0]} pos={[0, 0.01, 0]} color="#c7c9c6" rough={0.9} tex="concrete" />
      {[-1.4, 1.4].map((z) => [-3.6, -1.3, 1.0, 3.3].map((x) => (
        <group key={`${x}${z}`} position={[x, 0, z]}>
          <RoundedBox args={[2.0, 1.15, 1.3]} radius={0.03} position={[0, 0.63, 0]} castShadow receiveShadow><meshStandardMaterial color="#f2f4f5" roughness={0.5} /></RoundedBox>
          <Box size={[2.02, 0.12, 1.32]} pos={[0, 1.07, 0]} color={TRIM} />
          {[-0.5, 0.5].map(dx => (
            <group key={dx} position={[dx, 1.22, 0]}>
              <Box size={[0.72, 0.07, 0.8]} color="#879ba1" />
              <mesh position={[0, 0.05, 0]}>
                <cylinderGeometry args={[0.29, 0.29, 0.04, 14]} />
                <meshStandardMaterial color={DARK} />
              </mesh>
            </group>
          ))}
          {[-0.5, 0, 0.5].map((dx) => <Box key={dx} size={[0.02, 0.95, 0.02]} pos={[dx, 0.63, 0.66]} color="#c9d0d6" shadow={false} />)}
          <Box size={[0.32, 0.5, 0.7]} pos={[1.15, 0.3, 0]} color="#b8c0c7" metal={0.3} />
          <mesh position={[1.32, 0.34, 0]} rotation={[0, Math.PI / 2, 0]}><circleGeometry args={[0.18, 16]} /><meshStandardMaterial color="#59636e" /></mesh>
        </group>
      )))}
      <group position={[-5.1, 0, 0]}>
        <Box size={[0.9, 1.1, 1.3]} pos={[0, 0.58, 0]} color="#8d98a2" metal={0.35} rough={0.5} />
        {[-0.4, -0.13, 0.13, 0.4].map((z) => <Box key={z} size={[1.0, 0.8, 0.04]} pos={[0, 0.55, z]} color="#7a8590" metal={0.4} />)}
        {[-0.3, 0, 0.3].map((z) => <mesh key={z} position={[0, 1.3, z]} castShadow><cylinderGeometry args={[0.06, 0.08, 0.3, 10]} /><meshStandardMaterial color="#c6a46a" roughness={0.5} /></mesh>)}
      </group>
      <Inst items={fence.posts}><boxGeometry args={[0.05, 0.9, 0.05]} /><meshStandardMaterial color="#8a949d" metalness={0.5} roughness={0.45} /></Inst>
      <Inst items={fence.rails}><boxGeometry args={[1, 0.025, 0.025]} /><meshStandardMaterial color="#9aa3ab" metalness={0.5} roughness={0.45} /></Inst>
    </group>
  );
}

// Yol şeridi: eğri boyunca araziye oturan şerit geometrisi (kenarda biraz daha geniş koyu toprak omuz ayrı çizilir)
// Enine COLS parçalı şerit: yamaçta arazi şeridin ortasından taşıp yolu örtmesin; eğimde biraz daha yukarıda durur
function ribbon(r, w, lift) {
  const COLS = 6;
  const c = roadCurve(r); const n = Math.ceil(c.getLength() * 7);
  const pos = []; const uv = []; const idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n; const p = c.getPointAt(t); const tg = c.getTangentAt(t);
    const l = Math.hypot(tg.x, tg.z) || 1; const nx = -tg.z / l; const nz = tg.x / l;
    for (let k = 0; k <= COLS; k++) {
      const s = k / COLS * 2 - 1; const x = p.x + nx * w / 2 * s; const z = p.z + nz * w / 2 * s;
      const h = groundY(x, z);
      pos.push(x, h + lift + (h > 0.02 ? 0.05 : 0), z); uv.push(s, t);
      if (i < n && k < COLS) { const v = i * (COLS + 1) + k; const u = v + COLS + 1; idx.push(v, v + 1, u, v + 1, u + 1, u); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function ServiceVan() {
  return (
    <group position={[-31, 0.05, 6.86]}>
      <Box size={[1.65, 0.32, 0.65]} pos={[0, 0.27, 0]} color="#ec821d" />
      <Box size={[0.94, 0.44, 0.64]} pos={[-0.35, 0.62, 0]} color="#ffa724" />
      <Box size={[0.48, 0.32, 0.61]} pos={[0.36, 0.57, 0]} color="#17394a" />
      <Box size={[0.56, 0.06, 0.65]} pos={[0.35, 0.75, 0]} color="#ffac2b" />
      {[-1, 1].map(side => (
        <group key={side}>
          <Box size={[0.9, 0.09, 0.02]} pos={[-0.35, 0.49, side * 0.32]} />
          <Box size={[0.04, 0.1, 0.15]} pos={[0.82, 0.31, side * 0.21]} />
          {[-0.53, 0.53].map(x => (
            <mesh key={x} position={[x, 0.16, side * 0.3]} rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[0.16, 0.16, 0.13, 12]} />
              <meshStandardMaterial color={DARK} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

function Turnaround() {
  return (
    <group position={[TURN[0], 0, TURN[1]]}>
      <mesh position={[0, 0.021, 0]} receiveShadow>
        <cylinderGeometry args={[1.78, 1.8, 0.046, 40]} />
        <meshStandardMaterial color="#bcb9aa" />
      </mesh>
      <mesh position={[0, 0.031, 0]} receiveShadow>
        <cylinderGeometry args={[1.64, 1.64, 0.06, 40]} />
        <meshStandardMaterial color="#424d54" roughness={1} {...surfProps('gravel')} />
      </mesh>
      <mesh position={[0, 0.1, 0]}>
        <cylinderGeometry args={[0.63, 0.65, 0.1, 32]} />
        <meshStandardMaterial color="#e8dfc8" />
      </mesh>
      <mesh position={[0, 0.17, 0]} castShadow>
        <cylinderGeometry args={[0.54, 0.54, 0.07, 32]} />
        <meshStandardMaterial color="#659643" />
      </mesh>
      <Strut a={[0, 0.15, 0]} b={[0, 1.05, 0]} color="#745333" r={0.08} />
      <mesh position={[0, 1.22, 0]} castShadow>
        <icosahedronGeometry args={[0.64, 1]} />
        <meshStandardMaterial color="#639d36" flatShading />
      </mesh>
    </group>
  );
}

function Roads() {
  const roads = useMemo(() => ROADS.filter(r => !r[3]).map((r, i) => ({
    paved: r === ACCESS,
    edge: ribbon(r, r[1] + 0.26, 0.022 + i * 0.001),
    top: ribbon(r, r[1], r === ACCESS ? 0.05 : 0.032 + i * 0.002),
  })), []);
  const markings = useMemo(() => {
    const curve = roadCurve(ACCESS);
    const items = [];
    for (let d = 0.6; d < curve.getLength() - 1; d += 1.45) {
      const t = d / curve.getLength();
      const p = curve.getPointAt(t);
      const dir = curve.getTangentAt(t);
      if (Math.abs(p.x + 20.1) < 1 || Math.hypot(p.x - TURN[0], p.z - TURN[1]) < 1.9) continue;
      items.push({ p: [p.x, 0.057, p.z], r: [0, -Math.atan2(dir.z, dir.x), 0] });
    }
    return items;
  }, []);
  return (
    <group>
      {roads.map(({ edge, top, paved }, i) => (
        <group key={i}>
          <mesh geometry={edge} receiveShadow><meshStandardMaterial color={paved ? '#bcb9aa' : '#a18f70'} roughness={1} /></mesh>
          <mesh geometry={top} receiveShadow><meshStandardMaterial color={paved ? '#424d54' : '#d9cbac'} roughness={1} {...surfProps('gravel')} /></mesh>
        </group>
      ))}
      <Inst items={markings}><boxGeometry args={[0.74, 0.008, 0.075]} /><meshStandardMaterial color="#fffbe6" /></Inst>
      <Turnaround />
      <ServiceVan />
      {[[-34, 5.15], [-28.4, 5.07], [-23.1, 4.3], [-17.4, 5.86]].map(([x, z]) => (
        <group key={x} position={[x, 0, z]}>
          <Strut a={[0, 0, 0]} b={[0, 2.05, 0]} color={DARK} r={0.047} />
          <Strut a={[0, 2.05, 0]} b={[0, 2.23, 0.46]} color={DARK} r={0.039} />
          <Box size={[0.19, 0.09, 0.41]} pos={[0, 2.23, 0.55]} color={DARK} />
          <Box size={[0.15, 0.04, 0.36]} pos={[0, 2.17, 0.55]} color="#ffe4ad" />
        </group>
      ))}
    </group>
  );
}

// Kafes elektrik direkleri (depodan ada kenarına giden iletim hattı) ve sarkan üç iletken
const PY_H = 5.4;
const PY_ARMS = [[-1.05, 4.25], [1.05, 4.25], [0, PY_H + 0.1]]; // [yanal, yükseklik]
function Pylon({ x, z, rot }) {
  const struts = useMemo(() => {
    const s = []; const lv = [0, 1.35, 2.7, 3.9, PY_H];
    const hw = (y) => 0.55 - (0.43 * y) / PY_H;
    const corner = (y, i) => { const h = hw(y); return [[-h, y, -h], [h, y, -h], [h, y, h], [-h, y, h]][i]; };
    for (let i = 0; i < 4; i++) {
      s.push([corner(0, i), corner(PY_H, i), 0.035]);
      for (let k = 0; k < lv.length - 1; k++) {
        const j = (i + 1) % 4;
        s.push([corner(lv[k], i), corner(lv[k + 1], j), 0.014]);
        s.push([corner(lv[k], j), corner(lv[k + 1], i), 0.014]);
        s.push([corner(lv[k + 1], i), corner(lv[k + 1], j), 0.016]);
      }
    }
    s.push([[-1.15, 4.25, 0], [1.15, 4.25, 0], 0.03]);
    s.push([[-1.0, 4.25, 0], [-0.2, 4.95, 0], 0.016]);
    s.push([[1.0, 4.25, 0], [0.2, 4.95, 0], 0.016]);
    s.push([[0, PY_H - 0.2, 0], [0, PY_H + 0.2, 0], 0.03]);
    return s;
  }, []);
  return (
    <group position={[x, groundY(x, z) - 0.05, z]} rotation={[0, rot, 0]}>
      {struts.map(([a, b, r], i) => <Strut key={i} a={a} b={b} r={r} color="#8f989f" metal={0.55} seg={5} />)}
      {PY_ARMS.map(([dx, y]) => <mesh key={dx} position={[dx, y - 0.14, 0]}><cylinderGeometry args={[0.035, 0.035, 0.24, 8]} /><meshStandardMaterial color="#d7dde2" roughness={0.3} /></mesh>)}
      {[[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]].map(([fx, fz]) => <mesh key={`${fx}${fz}`} position={[fx, 0.06, fz]} receiveShadow><boxGeometry args={[0.26, 0.14, 0.26]} /><meshStandardMaterial color="#c9ccc8" roughness={0.9} /></mesh>)}
    </group>
  );
}
function PowerLine() {
  const d = useMemo(() => {
    // direk açısı: hat yönüne dik kollar
    const rots = PYLONS.map((p, i) => { const a = PYLONS[Math.max(0, i - 1)]; const b = PYLONS[Math.min(PYLONS.length - 1, i + 1)]; return Math.atan2(b[0] - a[0], b[1] - a[1]) + Math.PI / 2; });
    const end = (i, [dx, y]) => { const [x, z] = PYLONS[i]; const r = rots[i]; return [x + Math.cos(r) * dx, groundY(x, z) - 0.05 + y - 0.26, z - Math.sin(r) * dx]; };
    const wires = [];
    for (let i = 0; i < PYLONS.length - 1; i++) PY_ARMS.forEach((arm) => {
      const a = end(i, arm); const b = end(i + 1, arm); const N = 8;
      const pt = (k) => { const t = k / N; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 0.55 * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]; };
      for (let k = 0; k < N; k++) wires.push([pt(k), pt(k + 1)]);
    });
    return { rots, wires };
  }, []);
  return (
    <group>
      {PYLONS.map(([x, z], i) => <Pylon key={i} x={x} z={z} rot={d.rots[i]} />)}
      {d.wires.map(([a, b], i) => <Strut key={i} a={a} b={b} r={0.01} color="#3b434c" seg={4} />)}
    </group>
  );
}

// Ada kesiti: dört yanda pürüzlü, köşeli toprak/kaya yüzü (düz kutu kenarı yerine). Üstte koyu toprak, altta taşlı açık katman.
function Cliffs() {
  const geo = useMemo(() => {
    const rnd = rngf(17);
    const sides = [[ISLAND_CX, ZMAX, ISLAND_W, 0], [ISLAND_CX, ZMIN, ISLAND_W, Math.PI], [XMAX, 0, ISLAND_L, Math.PI / 2], [XMIN, 0, ISLAND_L, -Math.PI / 2]];
    const DEPTH = 1.6;
    const c = new THREE.Color(); const soil = new THREE.Color('#573525'); const mid = new THREE.Color('#905935'); const rock = new THREE.Color('#61483b');
    const geos = sides.map(([cx, cz, len, ry]) => {
      const g = new THREE.PlaneGeometry(len + 0.1, DEPTH, Math.round(len * 4), 16);
      const p = g.attributes.position; const uv = g.attributes.uv;
      const col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i); const y = p.getY(i) - DEPTH / 2 - 0.03; // üst kenar y=-0.03
        const dpt = -y; // 0 üst .. 1.6 alt
        const bump = Math.abs(Math.sin(x * 2.3 + y * 5.1) * Math.cos(x * 0.9 - y * 3.3)) * 0.1 + Math.abs(Math.sin(x * 7.3 - y * 9.7)) * 0.03 + rnd() * 0.035;
        p.setXYZ(i, x, y, dpt < 0.05 ? 0.005 : 0.03 + bump * Math.min(1, dpt * 3));
        uv.setXY(i, x / 2, y / 2);
        const layer = dpt < 0.35 ? soil : dpt < 0.9 ? mid : rock;
        c.copy(layer).offsetHSL(0, 0, (rnd() - 0.5) * 0.06 + Math.sin(x * 1.3 + dpt * 4) * 0.025).toArray(col, i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.rotateY(ry); g.translate(cx, 0, cz);
      return g;
    });
    const m = mergeGeometries(geos);
    m.computeVertexNormals();
    return m;
  }, []);
  return (
    <group userData={{ dynamic: true }}>
      <mesh geometry={geo} castShadow receiveShadow><meshStandardMaterial vertexColors flatShading roughness={1} bumpMap={surf('soil')} bumpScale={3} /></mesh>
    </group>
  );
}

// Sebze bahçesi: üç yükseltilmiş tarh (lahana, marul, sırıklı domates)
const BEDS_Z = [0, 2.2, 4.4];
function GardenBeds() {
  const d = useMemo(() => {
    const rnd = rngf(71);
    const heads = []; const stakes = []; const vines = []; const fruit = [];
    BEDS_Z.forEach((z, bi) => [-0.25, 0.25].forEach((dz) => {
      for (let i = 0; i < 7; i++) {
        const x = 8 - 1.2 + i * 0.4 + (rnd() - 0.5) * 0.05;
        if (bi < 2) {
          const r = bi === 0 ? 0.15 + rnd() * 0.03 : 0.11 + rnd() * 0.03;
          heads.push({ p: [x, 0.38 + r * 0.45, z + dz], s: [r, r * 0.75, r], r: [0, rnd() * 6, 0], c: new THREE.Color().setHSL(bi === 0 ? 0.25 + rnd() * 0.03 : 0.22 + rnd() * 0.04, 0.55, bi === 0 ? 0.42 + rnd() * 0.06 : 0.38 + rnd() * 0.08).getStyle() });
        } else if (i % 2 === 0) {
          stakes.push({ p: [x, 0.78, z + dz] });
          for (let k = 0; k < 3; k++) vines.push({ p: [x + (rnd() - 0.5) * 0.12, 0.55 + k * 0.25, z + dz + (rnd() - 0.5) * 0.12], s: [0.12, 0.12, 0.12], c: new THREE.Color().setHSL(0.3, 0.55, 0.28 + rnd() * 0.06).getStyle() });
          for (let k = 0; k < 3; k++) fruit.push({ p: [x + (rnd() - 0.5) * 0.18, 0.5 + rnd() * 0.6, z + dz + (rnd() - 0.5) * 0.18], s: [0.035, 0.035, 0.035] });
        }
      }
    }));
    return { heads, stakes, vines, fruit };
  }, []);
  return (
    <group>
      {BEDS_Z.map((z) => (
        <group key={z}>
          <Box size={[3.2, 0.34, 1.2]} pos={[8, 0.17, z]} color={WOOD} tex="wood" rough={0.85} />
          <Box size={[3.0, 0.02, 1.0]} pos={[8, 0.345, z]} color="#5a4733" shadow={false} tex="soil" />
          {[[-1.55, -0.55], [-1.55, 0.55], [1.55, -0.55], [1.55, 0.55]].map(([dx, dz]) => <Box key={`${dx}${dz}`} size={[0.1, 0.42, 0.1]} pos={[8 + dx, 0.21, z + dz]} color="#a37a47" tex="wood" rough={0.85} />)}
        </group>
      ))}
      <Inst items={d.heads}><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial roughness={0.8} flatShading /></Inst>
      <Inst items={d.stakes}><boxGeometry args={[0.03, 0.9, 0.03]} /><meshStandardMaterial color="#b08a5a" roughness={0.9} /></Inst>
      <Inst items={d.vines}><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial roughness={0.85} /></Inst>
      <Inst items={d.fruit}><sphereGeometry args={[1, 8, 6]} /><meshStandardMaterial color="#e2412f" roughness={0.45} /></Inst>
    </group>
  );
}

// Gölet: taş kenar, saz, nilüfer
function Pond({ pos }) {
  const d = useMemo(() => {
    const rnd = rngf(17);
    const stones = []; const reeds = []; const heads = []; const pads = [];
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2;
      const sc = 0.13 + rnd() * 0.1;
      stones.push({ p: [Math.cos(a) * 1.95, 0.07, Math.sin(a) * 1.42], s: [sc * 1.3, sc * 0.7, sc], r: [0, rnd() * 6, 0], c: new THREE.Color().setHSL(0.1, 0.04, 0.55 + rnd() * 0.2).getStyle() });
    }
    for (let i = 0; i < 26; i++) {
      const a = Math.PI * (0.95 + rnd() * 0.6);
      const r = 1.55 + rnd() * 0.3;
      const h = 0.5 + rnd() * 0.45;
      const x = Math.cos(a) * r * 1.0; const z = Math.sin(a) * r * 0.72;
      reeds.push({ p: [x, h / 2, z], s: [1, h, 1], r: [(rnd() - 0.5) * 0.2, 0, (rnd() - 0.5) * 0.2], c: new THREE.Color().setHSL(0.25 + rnd() * 0.04, 0.5, 0.35 + rnd() * 0.08).getStyle() });
      if (i % 3 === 0) heads.push({ p: [x, h + 0.02, z] });
    }
    [[0.4, 0.2], [0.7, -0.3], [-0.2, 0.5], [0.1, -0.55], [0.95, 0.25]].forEach(([x, z]) => pads.push({ p: [x, 0.075, z], r: [0, rnd() * 6, 0], s: [0.16 + rnd() * 0.06, 1, 0.16 + rnd() * 0.06] }));
    return { stones, reeds, heads, pads };
  }, []);
  return (
    <group position={pos}>
      <mesh position={[0, 0.02, 0]} scale={[1.9, 1, 1.38]} receiveShadow><cylinderGeometry args={[1, 1, 0.06, 40]} /><meshStandardMaterial color="#08696e" roughness={0.7} /></mesh>
      <mesh position={[0, 0.062, 0]} scale={[1.82, 1, 1.32]}><cylinderGeometry args={[1, 1, 0.01, 40]} /><meshPhysicalMaterial color="#32c9c0" transparent opacity={0.7} roughness={0.06} metalness={0.1} envMapIntensity={1.6} /></mesh>
      <Inst items={d.stones}><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={1} flatShading /></Inst>
      <Inst items={d.reeds}><coneGeometry args={[0.02, 1, 4]} /><meshStandardMaterial roughness={0.9} /></Inst>
      <Inst items={d.heads}><cylinderGeometry args={[0.025, 0.025, 0.12, 6]} /><meshStandardMaterial color="#6b4a2e" roughness={0.9} /></Inst>
      <Inst items={d.pads}><cylinderGeometry args={[1, 1, 0.008, 12, 1, false, 0, 5.6]} /><meshStandardMaterial color="#4f9a45" roughness={0.6} /></Inst>
    </group>
  );
}

// Hava istasyonu: sıcaklık/nem kutusu, dönen rüzgar ölçer, rüzgar gülü, küçük panel
function WeatherStation({ pos, tex }) {
  const cups = useRef();
  useFrame((_, dt) => { if (cups.current) cups.current.rotation.y += dt * 5; });
  return (
    <group position={pos}>
      <Box size={[0.42, 0.08, 0.42]} pos={[0, 0.04, 0]} color="#cdd3d8" rough={0.9} />
      <Strut a={[0, 0.05, 0]} b={[0, 3.1, 0]} r={0.035} color="#9aa6b2" metal={0.6} />
      <group position={[0, 1.5, 0.24]}>
        <Box size={[0.36, 0.42, 0.3]} color="#f7f9fa" rough={0.5} />
        {[0, 1, 2, 3, 4].map((i) => <Box key={i} size={[0.38, 0.02, 0.32]} pos={[0, -0.16 + i * 0.08, 0]} color="#dfe5ea" shadow={false} />)}
        <Box size={[0.44, 0.04, 0.38]} pos={[0, 0.23, 0]} color="#e6ebef" />
      </group>
      <Box size={[0.18, 0.24, 0.1]} pos={[0, 0.95, -0.1]} color="#2c3641" />
      <Box size={[0.04, 0.02, 0.01]} pos={[-0.04, 1.02, -0.045]} color="#22c55e" shadow={false}><meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={2} /></Box>
      <group position={[0, 2.25, -0.26]} rotation={[-0.6, 0, 0]}>
        <Box size={[0.52, 0.03, 0.42]} color="#c8d3de" metal={0.6} />
        <mesh position={[0, 0.017, 0]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[0.48, 0.38]} /><meshStandardMaterial map={tex} metalness={0.5} roughness={0.25} /></mesh>
      </group>
      <Box size={[0.9, 0.04, 0.04]} pos={[0, 3.0, 0]} color="#9aa6b2" metal={0.6} />
      <group position={[0.42, 3.1, 0]} rotation={[0, 0.6, 0]}>
        <Box size={[0.025, 0.025, 0.44]} color="#59636e" metal={0.5} />
        <Box size={[0.01, 0.14, 0.14]} pos={[0, 0, -0.2]} color="#e0483c" shadow={false} />
        <mesh position={[0, 0, 0.24]} rotation={[Math.PI / 2, 0, 0]}><coneGeometry args={[0.03, 0.07, 8]} /><meshStandardMaterial color="#59636e" /></mesh>
      </group>
      <group ref={cups} position={[-0.42, 3.14, 0]} userData={{ dynamic: true }}>
        <mesh position={[0, -0.05, 0]}><cylinderGeometry args={[0.012, 0.012, 0.12, 6]} /><meshStandardMaterial color="#59636e" /></mesh>
        {[0, 1, 2].map((i) => (
          <group key={i} rotation={[0, (i * Math.PI * 2) / 3, 0]}>
            <mesh position={[0.1, 0, 0]}><boxGeometry args={[0.2, 0.012, 0.012]} /><meshStandardMaterial color="#59636e" /></mesh>
            <mesh position={[0.2, 0, 0]} rotation={[0, 0, Math.PI / 2]}><sphereGeometry args={[0.045, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color="#2a303a" side={THREE.DoubleSide} /></mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

function CompostBins() {
  return (
    <group position={[9.1, 0, -8.2]}>
      {[-0.5, 0.5].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          {[0.12, 0.3, 0.48, 0.66].map((y) => (
            <group key={y}>
              <Box size={[0.9, 0.12, 0.04]} pos={[0, y, 0.45]} color={WOOD} tex="wood" rough={0.9} />
              <Box size={[0.9, 0.12, 0.04]} pos={[0, y, -0.45]} color={WOOD} tex="wood" rough={0.9} />
              <Box size={[0.04, 0.12, 0.9]} pos={[0.45, y, 0]} color="#b48855" tex="wood" rough={0.9} />
              <Box size={[0.04, 0.12, 0.9]} pos={[-0.45, y, 0]} color="#b48855" tex="wood" rough={0.9} />
            </group>
          ))}
          <Box size={[0.84, 0.1, 0.84]} pos={[0, 0.58, 0]} color="#5a4230" rough={1} shadow={false} tex="soil" />
        </group>
      ))}
    </group>
  );
}

function Beehive({ pos }) {
  return (
    <group position={pos}>
      {[-0.18, 0.18].map((x) => [-0.18, 0.18].map((z) => <Box key={`${x}${z}`} size={[0.05, 0.3, 0.05]} pos={[x, 0.15, z]} color="#38424d" metal={0.3} />))}
      <Box size={[0.5, 0.22, 0.5]} pos={[0, 0.41, 0]} color="#f2c84b" rough={0.6} />
      <Box size={[0.5, 0.22, 0.5]} pos={[0, 0.64, 0]} color="#f7f1e1" rough={0.6} />
      <Box size={[0.58, 0.06, 0.58]} pos={[0, 0.78, 0]} color="#8d98a4" metal={0.5} />
      <Box size={[0.2, 0.025, 0.02]} pos={[0, 0.33, 0.255]} color="#2c3641" shadow={false} />
    </group>
  );
}

function Wheelbarrow({ pos, rot = 0 }) {
  return (
    <group position={pos} rotation={[0, rot, 0]}>
      <Box size={[0.55, 0.22, 0.75]} pos={[0, 0.42, 0]} color="#2f8f5b" metal={0.3} rough={0.5} />
      <Box size={[0.47, 0.02, 0.67]} pos={[0, 0.535, 0]} color="#5b4330" rough={1} shadow={false} />
      <mesh position={[0, 0.17, 0.48]} rotation={[0, Math.PI / 2, 0]} castShadow><torusGeometry args={[0.14, 0.045, 8, 18]} /><meshStandardMaterial color="#1f2933" roughness={0.8} /></mesh>
      {[-0.2, 0.2].map((x) => (
        <group key={x}>
          <Strut a={[x, 0.32, 0.4]} b={[x * 1.3, 0.5, -0.75]} r={0.02} color="#59636e" metal={0.5} />
          <Strut a={[x, 0.32, -0.25]} b={[x, 0.02, -0.35]} r={0.018} color="#59636e" metal={0.5} />
        </group>
      ))}
    </group>
  );
}

function SoilPallet() {
  return (
    <group position={[8.6, 0, -5.6]} rotation={[0, 0.15, 0]}>
      <Box size={[1.2, 0.12, 1.0]} pos={[0, 0.06, 0]} color="#c9a26e" tex="wood" rough={0.9} />
      {[[-0.3, 0.22, -0.22], [0.3, 0.22, -0.22], [-0.3, 0.22, 0.22], [0.3, 0.22, 0.22], [0, 0.38, -0.1], [0.05, 0.38, 0.25]].map(([x, y, z], i) => (
        <RoundedBox key={i} args={[0.56, 0.16, 0.4]} radius={0.05} smoothness={2} position={[x, y, z]} rotation={[0, (i % 2) * 0.1, 0]} castShadow receiveShadow>
          <meshStandardMaterial color={i % 3 === 0 ? '#3f6b3a' : '#7a5a3a'} roughness={0.7} />
        </RoundedBox>
      ))}
    </group>
  );
}

function LampPost({ x, z }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.55, 0]} castShadow><cylinderGeometry args={[0.03, 0.04, 1.1, 8]} /><meshStandardMaterial color="#38424d" metalness={0.5} /></mesh>
      <mesh position={[0, 1.15, 0]} castShadow><coneGeometry args={[0.16, 0.12, 8]} /><meshStandardMaterial color="#38424d" metalness={0.5} /></mesh>
      <mesh position={[0, 1.07, 0]}><sphereGeometry args={[0.06, 12, 10]} /><meshStandardMaterial color="#fff3cf" emissive="#ffd98a" emissiveIntensity={2.2} /></mesh>
    </group>
  );
}

function Planter({ x }) {
  const items = useMemo(() => {
    const rnd = rngf(Math.abs(x) * 10 + 9);
    const leaves = []; const flowers = [];
    for (let i = 0; i < 22; i++) {
      const px = x + (rnd() - 0.5) * 0.7;
      const pz = 6.05 + (rnd() - 0.5) * 0.25;
      leaves.push({ p: [px, 0.42 + rnd() * 0.08, pz], s: [0.13, 0.1, 0.13], c: new THREE.Color().setHSL(0.28 + rnd() * 0.05, 0.64, 0.15).getStyle() });
      if (i % 2 === 0) flowers.push({ p: [px + 0.03, 0.55 + rnd() * 0.06, pz], s: [0.07, 0.065, 0.07], c: ['#ff4734', '#ff9e17', '#fff6d9'][i % 3] });
    }
    return { leaves, flowers };
  }, [x]);
  return (
    <group>
      <Box size={[0.9, 0.32, 0.42]} pos={[x, 0.2, 6.05]} color={WOOD} tex="wood" rough={0.8} />
      <Box size={[0.8, 0.02, 0.34]} pos={[x, 0.37, 6.05]} color="#5a4733" shadow={false} tex="soil" />
      <Inst items={items.leaves}><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial roughness={0.8} /></Inst>
      <Inst items={items.flowers}><sphereGeometry args={[1, 8, 6]} /><meshStandardMaterial roughness={0.6} /></Inst>
    </group>
  );
}

function Bench({ pos }) {
  return (
    <group position={pos}>
      <Box size={[1.4, 0.06, 0.4]} pos={[0, 0.42, 0]} color={WOOD} tex="wood" rough={0.8} />
      <Box size={[1.4, 0.3, 0.05]} pos={[0, 0.66, -0.2]} color={WOOD} tex="wood" rough={0.8} />
      {[-0.6, 0.6].map((x) => <Box key={x} size={[0.06, 0.42, 0.36]} pos={[x, 0.21, 0]} color="#38424d" metal={0.4} />)}
    </group>
  );
}

function Crates() {
  return (
    <group position={[4.4, 0, -5.9]}>
      {[[0, 0.2, 0], [0.55, 0.2, 0.05], [0.25, 0.6, 0.02]].map(([x, y, z], i) => (
        <group key={i} position={[x, y, z]} rotation={[0, i * 0.2, 0]}>
          <Box size={[0.5, 0.38, 0.4]} color={WOOD} tex="wood" rough={0.85} />
          {[-0.1, 0.1].map((dy) => <Box key={dy} size={[0.52, 0.04, 0.42]} pos={[0, dy, 0]} color="#a37a47" tex="wood" shadow={false} />)}
        </group>
      ))}
    </group>
  );
}

function Signpost({ tex }) {
  return (
    <group position={[-1.9, 0, 7.6]} rotation={[0, 0.25, 0]}>
      {[-0.4, 0.4].map((x) => <Box key={x} size={[0.06, 1.2, 0.06]} pos={[x, 0.6, 0]} color={WOOD} tex="wood" rough={0.8} />)}
      <Box size={[1.1, 0.55, 0.05]} pos={[0, 1.0, 0.04]} color="#f7f9fa" />
      <mesh position={[0, 1.0, 0.07]}><planeGeometry args={[1.05, 0.5]} /><meshStandardMaterial map={tex} /></mesh>
    </group>
  );
}

// Yumuşak zemin gölgeleri (güneşin tersi yönüne kaymış radyal degrade); gerçek gölge haritası çim üstünde görünmediği için.
function useBlobTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, 'rgba(12,24,12,0.95)');
    gr.addColorStop(0.55, 'rgba(12,24,12,0.55)');
    gr.addColorStop(1, 'rgba(12,24,12,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }, []);
}

function Blob({ tex, x, z, w, d = w, o = 0.45, y = 0.014 }) {
  return (
    <mesh position={[x + 0.35 * Math.min(w, 3), y, z + 0.25 * Math.min(w, 3)]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
      <planeGeometry args={[w, d]} />
      <meshBasicMaterial map={tex} transparent opacity={o} depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} />
    </mesh>
  );
}

const ORCHARD = [[-8.5, -9.6, 0.95, 0.31], [-5.0, -10.2, 0.85, 0.27], [-1.5, -9.8, 1.0, 0.33], [2.0, -10.1, 0.9, 0.29], [5.5, -9.6, 1.05, 0.32], [9.0, -10.3, 0.85, 0.28], [-9.6, 4.6, 0.9, 0.3], [9.6, 9.4, 0.75, 0.29]];
const SHRUBS = [[-4.3, 6.8, 0.5], [4.4, 6.9, 0.55], [-5.4, -6.4, 0.6], [5.3, 1.8, 0.45], [5.5, 4.4, 0.4], [-3.4, 4.2, 0.35],
  [-9.6, -10.6, 0.6], [9.8, -10.8, 0.55], [-9.8, 1.8, 0.5], [9.8, -2.2, 0.5], [3.6, 10.9, 0.45], [-3.6, 10.9, 0.45], [-9.8, 10.6, 0.5], [6.2, -9.2, 0.45]];

// Ön bahçe: aynı geometriyi paylaşan tarhlar, yapraklar ve çiçekler.
function FlowerPlots() {
  const { timber, leaves, blooms } = useMemo(() => {
    const rnd = rngf(140);
    const timber = [], leaves = [], blooms = [];
    for (const [cx, width, colors] of [
      [-7, 10, ['#ff8041', '#ffc641', '#fff0bd', '#ee5340', '#ffa62b', '#ffd047']],
      [5.8, 8, ['#f76346', '#ffb48a', '#fff4cf', '#ffc638', '#ff853e', '#ed5540']],
    ]) {
      for (const z of [12.5, 21.5]) {
        for (let i = 0; i <= width; i += 2) {
          timber.push({ p: [cx - width / 2 + i, 0.43, z], s: [0.14, 0.86, 0.14], c: WOOD });
        }
        for (const y of [0.31, 0.65]) timber.push({ p: [cx, y, z], s: [width, 0.11, 0.09], c: WOOD });
      }
      colors.forEach((color, row) => {
        const z = 13.5 + row * 1.4;
        timber.push({ p: [cx, 0.095, z], s: [width - 0.6, 0.17, 1], c: '#754129' });
        for (let i = 0; i < (width - 0.8) * 5; i++) {
          const x = cx - width / 2 + 0.46 + i * 0.2;
          const h = 0.19 + rnd() * 0.12;
          for (const side of [-1, 1]) {
            const dz = z + side * (0.12 + rnd() * 0.21);
            leaves.push({ p: [x, 0.29, dz], s: [0.22, h, 0.24], c: rnd() < 0.5 ? '#438146' : '#679538' });
            blooms.push({ p: [x, 0.28 + h, dz], s: [0.115, 0.105, 0.115], c: color });
          }
        }
      });
    }
    return { timber, leaves, blooms };
  }, []);
  return (
    <group>
      <Inst items={timber}><boxGeometry /><meshStandardMaterial roughness={0.94} /></Inst>
      <Inst items={leaves}><icosahedronGeometry /><meshStandardMaterial flatShading /></Inst>
      <Inst items={blooms}><dodecahedronGeometry /><meshStandardMaterial flatShading /></Inst>
    </group>
  );
}

function Surroundings() {
  const solarTex = useSolarTexture();
  const signTex = useSignTexture();
  const blobTex = useBlobTexture();
  const d = useMemo(() => {
    const rnd = rngf(33);
    const tufts = []; const pebbles = []; const shrubs = []; const flowers = []; const stones = []; const meadow = [];
    for (let i = 0; i < 3800; i++) {
      const x = rx(rnd, 0.3);
      const z = rz(rnd, 0.3);
      if (!lawnFree(x, z)) continue;
      tufts.push({ p: [x, 0.05 + groundY(x, z), z], r: [0, rnd() * 6, (rnd() - 0.5) * 0.4], s: [0.6 + rnd() * 0.6, 0.4 + rnd() * 0.5, 0.6 + rnd() * 0.6], c: new THREE.Color().setHSL(0.18 + rnd() * 0.07, 0.45, 0.14 + rnd() * 0.08).getStyle() });
    }
    [-4.35, 4.35].forEach((cx) => {
      for (let i = 0; i < 140; i++) pebbles.push({ p: [cx + (rnd() - 0.5) * 0.7, 0.05, (rnd() - 0.5) * 12], s: [0.04 + rnd() * 0.04, 0.03 + rnd() * 0.03, 0.04 + rnd() * 0.04], r: [0, rnd() * 6, 0], c: new THREE.Color().setHSL(0.08, 0.05, 0.55 + rnd() * 0.25).getStyle() });
    });
    SHRUBS.forEach(([x, z, s]) => {
      for (let k = 0; k < 4; k++) {
        const bx = x + (rnd() - 0.5) * 0.8;
        const bz = z + (rnd() - 0.5) * 0.8;
        const bs = s * (0.6 + rnd() * 0.5);
        const gy = plantY(bx, bz);
        shrubs.push({ p: [bx, bs * 0.7 + gy, bz], s: [bs, bs * 0.8, bs], c: new THREE.Color().setHSL(0.23 + rnd() * 0.05, 0.59, 0.115 + rnd() * 0.07).getStyle() });
        if (rnd() > 0.45) {
          for (let f = 0; f < 5; f++) flowers.push({ p: [bx + (rnd() - 0.5) * bs * 1.3, bs * 1.0 + rnd() * bs * 0.3 + gy, bz + (rnd() - 0.5) * bs * 1.3], s: [0.045, 0.045, 0.045], c: ['#ff8fb1', '#ffd166', '#ffffff', '#c4a3ff'][Math.floor(rnd() * 4)] });
        }
      }
    });
    // çiçek tarlası (sol orta, kovanların yanı)
    for (let i = 0; i < 260; i++) {
      const x = -9.9 + rnd() * 3.0; const z = 0.6 + rnd() * 3.3;
      if (!lawnFree(x, z)) continue;
      meadow.push({ p: [x, 0.16 + rnd() * 0.1 + groundY(x, z), z], s: [0.05, 0.05, 0.05], c: ['#ff8fb1', '#ffd166', '#ffffff', '#c4a3ff', '#ff7a59'][Math.floor(rnd() * 5)] });
    }
    for (let i = 0; i < 3; i++) stones.push({ p: [(rnd() - 0.5) * 0.3, 0.03, 6.75 + i * 0.5] });
    // toprak kesitinden çıkan taşlar (dört yan yüz)
    const rocks = [];
    for (let i = 0; i < 700; i++) {
      const side = i % 4; const t = (rnd() - 0.5) * 0.98; const y = -0.5 - rnd() * 1.05;
      const sc = 0.05 + rnd() * 0.1 * (1 + (-y - 0.5));
      const e = sc * 0.3 - 0.06; // yarısından çoğu kaya yüzünün içinde
      const p = side === 0 ? [ISLAND_CX + t * ISLAND_W, y, ZMAX - e] : side === 1 ? [ISLAND_CX + t * ISLAND_W, y, ZMIN + e] : side === 2 ? [XMAX - e, y, t * ISLAND_L] : [XMIN + e, y, t * ISLAND_L];
      rocks.push({ p, s: [sc * 1.4, sc * 0.8, sc * 1.1], r: [rnd() * 3, rnd() * 6, 0], c: new THREE.Color().setHSL(0.08 + rnd() * 0.03, 0.1, 0.3 + rnd() * 0.14).getStyle() });
    }
    // tepelerde yarı gömülü kayalar
    const boulders = [];
    for (let i = 0; i < 5000 && boulders.length < 95; i++) {
      const x = rx(rnd, 0.75); const z = rz(rnd, 0.75);
      const g = groundY(x, z);
      if (g < 0.3 || onRoad(x, z) || foundations.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < 1.3)) continue;
      const sc = 0.07 + rnd() * 0.12;
      boulders.push({ p: [x, g - sc * 0.35, z], s: [sc * 1.3, sc * 0.8, sc], r: [rnd() * 0.6, rnd() * 6, rnd() * 0.4], c: new THREE.Color().setHSL(0.08 + rnd() * 0.04, 0.1, 0.27 + rnd() * 0.1).getStyle() });
    }
    const shrubShadows = shrubs.filter((s) => s.p[1] - s.s[1] * 0.875 < 0.05).map((s) => ({ p: [s.p[0] + 0.3, 0.016, s.p[2] + 0.22], r: [-Math.PI / 2, 0, 0], s: [s.s[0] * 2.6, s.s[0] * 2.6, 1] }));
    return { tufts, pebbles, shrubs, flowers, stones, shrubShadows, meadow, rocks, boulders };
  }, []);
  return (
    <group>
      {/* diorama bloğu: çim + katmanlı toprak kesiti (üst toprak, alt toprak, taşlı katman) */}
      <RoundedBox args={[ISLAND_W + 0.08, 0.14, ISLAND_L + 0.08]} radius={0.04} smoothness={2} position={[ISLAND_CX, -0.06, 0]} castShadow receiveShadow><meshStandardMaterial color="#568342" roughness={0.97} {...surfProps('grass')} /></RoundedBox>
      <Box size={[ISLAND_W - 0.02, 1.48, ISLAND_L - 0.02]} pos={[ISLAND_CX, -0.86, 0]} color="#5a4835" rough={1} shadow={false} />
      <Cliffs />
      <Inst items={d.rocks}><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={1} flatShading /></Inst>
      <Terrain />
      <Inst items={d.boulders}><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial roughness={0.95} flatShading /></Inst>
      {/* beton apron + derz çizgileri */}
      <RoundedBox args={[7.6, 0.06, 12.2]} radius={0.04} smoothness={3} position={[0, 0.0, 0]} receiveShadow><meshStandardMaterial color="#d2d5d6" roughness={0.85} {...surfProps('concrete')} /></RoundedBox>
      {[-4, -2, 0, 2, 4].map((z) => <Box key={z} size={[7.6, 0.065, 0.025]} pos={[0, 0.0, z]} color="#b4babf" shadow={false} />)}
      {/* giriş yolu: taş plakalar + çakıl yollar */}
      {d.stones.map((s, i) => <Box key={i} size={[1.2, 0.05, 0.4]} pos={s.p} color="#eef0f1" rough={0.9} tex="concrete" />)}
      <Box size={[1.3, 0.04, ISLAND_L / 2 - 8.3]} pos={[0, 0.0, (8.1 + ISLAND_L / 2 - 0.2) / 2]} color="#e2dccd" rough={1} shadow={false} tex="gravel" />
      <Box size={[14.1, 0.035, 0.9]} pos={[1.45, 0.0, 10.1]} color="#e2dccd" rough={1} shadow={false} tex="gravel" />
      <Box size={[0.9, 0.028, 4.4]} pos={[8, 0.0, 7.65]} color="#e2dccd" rough={1} shadow={false} tex="gravel" />
      {/* çakıl şeritler */}
      {[-4.35, 4.35].map((x) => <Box key={x} size={[0.95, 0.04, 12]} pos={[x, 0.0, 0]} color="#dadcdd" rough={1} shadow={false} tex="gravel" />)}
      <Inst items={d.pebbles}><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial roughness={1} flatShading /></Inst>
      <Inst items={d.tufts}><coneGeometry args={[0.05, 0.22, 5]} /><meshStandardMaterial roughness={0.9} /></Inst>
      <Inst items={d.shrubs}><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial roughness={0.9} /></Inst>
      <Inst items={d.flowers}><sphereGeometry args={[1, 8, 6]} /><meshStandardMaterial roughness={0.6} /></Inst>
      <Inst items={d.meadow}><sphereGeometry args={[1, 6, 4]} /><meshStandardMaterial roughness={0.6} /></Inst>

      {/* yumuşak zemin gölgeleri */}
      <Blob tex={blobTex} x={0} z={0} w={9.5} d={13.5} o={0.28} y={0.012} />
      <Blob tex={blobTex} x={-5.0} z={-6.4} w={3.2} o={0.5} />
      <Blob tex={blobTex} x={4.6} z={-6.6} w={2.8} o={0.5} />
      <Blob tex={blobTex} x={-5.5} z={6.2} w={2.4} o={0.5} />
      <Blob tex={blobTex} x={5.0} z={-3.2} w={3.0} d={3.6} o={0.55} />
      <Blob tex={blobTex} x={-4.8} z={-3.8} w={2.2} o={0.5} />
      <Blob tex={blobTex} x={3.1} z={-4.75} w={1.1} o={0.5} />
      <Blob tex={blobTex} x={4.7} z={-5.9} w={1.8} d={1.3} o={0.5} />
      <Blob tex={blobTex} x={3.2} z={7.0} w={2.0} d={1.0} o={0.45} />
      <Blob tex={blobTex} x={-1.6} z={6.05} w={1.4} d={0.9} o={0.45} />
      <Blob tex={blobTex} x={1.6} z={6.05} w={1.4} d={0.9} o={0.45} />
      <Blob tex={blobTex} x={-4.9} z={0} w={2.8} d={6.8} o={0.35} />
      {ORCHARD.filter(([x, z]) => groundY(x, z) < 0.02).map(([x, z, s]) => <Blob key={`${x}${z}`} tex={blobTex} x={x} z={z} w={2.8 * s} o={0.5} />)}
      <Blob tex={blobTex} x={8} z={2.2} w={4.0} d={5.6} o={0.3} />
      <Blob tex={blobTex} x={9.1} z={-8.2} w={2.4} d={1.4} o={0.45} />
      <Blob tex={blobTex} x={8.6} z={-5.6} w={1.6} d={1.3} o={0.45} />
      <Blob tex={blobTex} x={-8.6} z={-1.3} w={1.0} d={2.2} o={0.4} />
      <Inst items={d.shrubShadows}><planeGeometry args={[1, 1]} /><meshBasicMaterial map={blobTex} transparent opacity={0.45} depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} /></Inst>

      <Woodland tex={blobTex} />
      {/* enerji sahası: kıvrımlı yollar, GES, batarya deposu, türbinler, elektrik hattı */}
      <Roads />
      <SolarField tex={solarTex} />
      <Storage />
      {TURBINES.map(([x, z, s, ph]) => <Turbine key={`${x}${z}`} x={x} z={z} s={s} phase={ph} />)}
      <PowerLine />
      <GroundSolar tex={solarTex} />
      <Shed />
      <WaterTank />
      <RainBarrel />
      <Crates />
      <Bench pos={[3.2, 0, 7.0]} />
      <Planter x={-1.6} />
      <Planter x={1.6} />
      <LampPost x={-1.3} z={7.4} />
      <LampPost x={1.3} z={7.4} />
      <LampPost x={-0.95} z={10.6} />
      <LampPost x={0.95} z={10.6} />
      <LampPost x={7.45} z={8.8} />
      <Signpost tex={signTex} />

      <FlowerPlots />
      <GardenBeds />
      <Wheelbarrow pos={[6.3, 0, 5.9]} rot={0.7} />
      <Pond pos={[-7.4, 0, 8.0]} />
      <WeatherStation pos={[5.6, 0, 7.4]} tex={solarTex} />
      <CompostBins />
      <SoilPallet />
      <Beehive pos={[-8.6, 0, -2.0]} />
      <Beehive pos={[-8.6, 0, -0.6]} />
    </group>
  );
}

/* ---------- uyarı pini: aktif uyarılar seranın üstünde tek kartta (kart + çizgi + nokta) ---------- */
// alerts: [{ key, tone:"high"|"mid", title, sub }]; nokta rengi en ciddi uyarıya göre
function Pins({ alerts }) {
  const tone = alerts.some((x) => x.tone === "high") ? "high" : "mid";
  return (
    <Html position={[0, RIDGE + 0.3, 0]} zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
      <div className={`gh-pin ${tone}`}>
        <ul className="gh-pin-card">
          {alerts.map(({ key, tone: t, title, sub }) => <li key={key} className={t}><b>{title}</b>{sub && <span>{sub}</span>}</li>)}
        </ul>
        <i className="gh-pin-line" />
        <i className="gh-pin-dot" />
      </div>
    </Html>
  );
}

/* ---------- ana model ---------- */
export default function GreenhouseModel({ alerts = [] }) {
  const ventAngle = 0.55;
  return (
    <group position={[-ISLAND_CX, 0, 0]}>{/* ada ekranda ortalanır, sera sağda kalır */}
      <Environment resolution={128} frames={1} environmentIntensity={0.23}>
        <Lightformer form="rect" intensity={2.4} position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={[24, 24, 1]} />
        <Lightformer form="rect" intensity={1.6} position={[-12, 4, 0]} rotation-y={Math.PI / 2} scale={[24, 8, 1]} />
        <Lightformer form="rect" intensity={1.4} position={[12, 4, 6]} rotation-y={-Math.PI / 2} scale={[24, 8, 1]} />
      </Environment>

      <ContactShadows position={[ISLAND_CX, 0.045, 0]} scale={66} blur={2.2} far={4} opacity={0.5} resolution={1024} frames={1} color="#1d2b1a" />

      {/* yumuşak zemin gölgesi + iç zemin */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.6, 0]} receiveShadow>
        <planeGeometry args={[90, 90]} />
        <shadowMaterial opacity={0.22} />
      </mesh>
      <Bake>
        {/* iç zemin: rafların altı çakıllı zemin örtüsü, ortada beton yürüme yolu + drenaj kanalı */}
        <Box size={[2 * HW + 0.2, 0.04, 2 * HL + 0.2]} pos={[0, 0.02, 0]} color="#7a7d72" rough={0.95} tex="gravel" />
        <Box size={[1.8, 0.012, 2 * HL]} pos={[0, 0.045, 0]} color="#d4d6d3" rough={0.85} shadow={false} tex="concrete" />
        <Box size={[0.14, 0.012, 2 * HL - 0.4]} pos={[0, 0.047, 0]} color="#2c3641" metal={0.5} shadow={false} />
        {[-0.08, 0.08].map((x) => <Box key={x} size={[0.02, 0.014, 2 * HL - 0.4]} pos={[x, 0.048, 0]} color="#9aa6b2" metal={0.6} shadow={false} />)}
        <Frame />
        <SideWall x={-HW} />
        <SideWall x={HW} />
        <GableEnd z={-HL} />
        <GableEnd z={HL} door />
        <RoofSlope side={-1} ventAngle={ventAngle} />
        <RoofSlope side={1} ventAngle={ventAngle} />

        <Racks />
        <HafFan z={-1} />
        <HafFan z={3} />
        <Cabinet />
        <GrowLights />
        <ShadeScreen />
        <PottingBench />
        <HoseReel />
        <SensorNode pos={[0.85, 1.5, 0]} s={1} />
        <SensorNode pos={[-0.85, 1.5, -3.4]} s={-1} />
        <SensorNode pos={[-0.85, 1.5, 3.4]} s={-1} />
        <Co2Sensor pos={[2.44, 1.4, -2]} />
        <Plumbing />
        <Surroundings />
      </Bake>
      {alerts.length > 0 && <Pins alerts={alerts} />}
    </group>
  );
}
