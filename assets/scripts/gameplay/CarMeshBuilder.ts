import { Mesh, utils } from 'cc';
import type { CarTier } from '../data/ConfigTypes';

interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

class MeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private indices: number[] = [];

  addTri(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple, hintOut?: Vec3Tuple): void {
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;

    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) return;
    nx /= len;
    ny /= len;
    nz /= len;

    let p1 = b;
    let p2 = c;
    if (hintOut && nx * hintOut.x + ny * hintOut.y + nz * hintOut.z < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
      p1 = c;
      p2 = b;
    }

    const base = this.positions.length / 3;
    this.positions.push(a.x, a.y, a.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uvs.push(0, 0, 1, 0, 1, 1);
    this.indices.push(base, base + 1, base + 2);
  }

  /**
   * 添加面向指定法向提示的四边形（自动修正顶点绕序，保证法线永远朝外）
   */
  addQuad(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple, d: Vec3Tuple, hintOut?: Vec3Tuple): void {
    this.addTri(a, b, c, hintOut);
    this.addTri(a, c, d, hintOut);
  }

  /**
   * 添加对称梯形/楔形块（用于保险杠、扰流尾翼、轮眉等汽车造型组件）
   */
  addTaperedBox(
    cx: number,
    cy: number,
    cz: number,
    wFront: number,
    wRear: number,
    hFront: number,
    hRear: number,
    length: number,
    yShiftFront = 0,
    yShiftRear = 0
  ): void {
    const zf = cz - length * 0.5;
    const zr = cz + length * 0.5;
    const hf = hFront * 0.5;
    const hr = hRear * 0.5;
    const wf = wFront * 0.5;
    const wr = wRear * 0.5;

    const flb = { x: -wf, y: cy - hf + yShiftFront, z: zf };
    const frb = { x: wf, y: cy - hf + yShiftFront, z: zf };
    const flt = { x: -wf, y: cy + hf + yShiftFront, z: zf };
    const frt = { x: wf, y: cy + hf + yShiftFront, z: zf };

    const rlb = { x: -wr, y: cy - hr + yShiftRear, z: zr };
    const rrb = { x: wr, y: cy - hr + yShiftRear, z: zr };
    const rlt = { x: -wr, y: cy + hr + yShiftRear, z: zr };
    const rrt = { x: wr, y: cy + hr + yShiftRear, z: zr };

    this.addQuad(frb, flb, flt, frt, { x: 0, y: 0, z: -1 }); // Front
    this.addQuad(rlb, rrb, rrt, rlt, { x: 0, y: 0, z: 1 });  // Rear
    this.addQuad(rrb, frb, frt, rrt, { x: 1, y: 0, z: 0 });  // Right
    this.addQuad(flb, rlb, rlt, flt, { x: -1, y: 0, z: 0 }); // Left
    this.addQuad(rlt, rrt, frt, flt, { x: 0, y: 1, z: 0 });  // Top
    this.addQuad(flb, frb, rrb, rlb, { x: 0, y: -1, z: 0 }); // Bottom
  }

  build(): Mesh {
    return utils.MeshUtils.createMesh({
      positions: this.positions,
      normals: this.normals,
      uvs: this.uvs,
      indices: this.indices,
    });
  }
}

interface LoftStation {
  z: number;
  yBot: number;
  yTop: number;
  wBot: number;
  wTop: number;
}

function loftStations(mb: MeshBuilder, stations: readonly LoftStation[]): void {
  if (stations.length < 2) return;

  // Front cap (at stations[0])
  const s0 = stations[0];
  mb.addQuad(
    { x: s0.wBot, y: s0.yBot, z: s0.z },
    { x: -s0.wBot, y: s0.yBot, z: s0.z },
    { x: -s0.wTop, y: s0.yTop, z: s0.z },
    { x: s0.wTop, y: s0.yTop, z: s0.z },
    { x: 0, y: 0, z: -1 }
  );

  // Rear cap (at last station)
  const sn = stations[stations.length - 1];
  mb.addQuad(
    { x: -sn.wBot, y: sn.yBot, z: sn.z },
    { x: sn.wBot, y: sn.yBot, z: sn.z },
    { x: sn.wTop, y: sn.yTop, z: sn.z },
    { x: -sn.wTop, y: sn.yTop, z: sn.z },
    { x: 0, y: 0, z: 1 }
  );

  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];

    // Top surface
    mb.addQuad(
      { x: -b.wTop, y: b.yTop, z: b.z },
      { x: b.wTop, y: b.yTop, z: b.z },
      { x: a.wTop, y: a.yTop, z: a.z },
      { x: -a.wTop, y: a.yTop, z: a.z },
      { x: 0, y: 1, z: 0 }
    );
    // Bottom surface
    mb.addQuad(
      { x: -a.wBot, y: a.yBot, z: a.z },
      { x: a.wBot, y: a.yBot, z: a.z },
      { x: b.wBot, y: b.yBot, z: b.z },
      { x: -b.wBot, y: b.yBot, z: b.z },
      { x: 0, y: -1, z: 0 }
    );
    // Right flank (+X)
    mb.addQuad(
      { x: b.wBot, y: b.yBot, z: b.z },
      { x: a.wBot, y: a.yBot, z: a.z },
      { x: a.wTop, y: a.yTop, z: a.z },
      { x: b.wTop, y: b.yTop, z: b.z },
      { x: 1, y: 0.25, z: 0 }
    );
    // Left flank (-X)
    mb.addQuad(
      { x: -a.wBot, y: a.yBot, z: a.z },
      { x: -b.wBot, y: b.yBot, z: b.z },
      { x: -b.wTop, y: b.yTop, z: b.z },
      { x: -a.wTop, y: a.yTop, z: a.z },
      { x: -1, y: 0.25, z: 0 }
    );
  }
}

export interface CarMeshSet {
  bodyMesh: Mesh;
  glassMesh: Mesh;
  trimMesh: Mesh;
}

const meshCache = new Map<CarTier, CarMeshSet>();

/**
 * 构建真实流线型 Low-Poly 汽车 3D 网格组（车壳 + 玻璃座舱 + 下包围轮眉）：
 * - 通过多截面放样塑造真实汽车腰线、倾斜机盖、内收座舱（tumblehome）与溜背车尾
 * - 每组仅 3 个 Mesh，极大降低 DrawCall 同时彻底告别“叠方块”观感
 */
export function getCarMeshSet(tier: CarTier): CarMeshSet {
  const existing = meshCache.get(tier);
  if (existing) return existing;

  const isCompact = tier === 'T1';
  const isSport = tier === 'T2' || tier === 'T4';
  const lenScale = isCompact ? 0.86 : tier === 'T4' ? 1.06 : 1.0;
  const roofH = isCompact ? 1.38 : isSport ? 1.24 : 1.30;
  const beltY = isCompact ? 0.78 : 0.75;
  const halfW = isCompact ? 0.86 : tier === 'T4' ? 0.96 : 0.92;

  // 1. 车漆主体（下车体 + 倾斜车顶轮廓框架）
  const bodyMb = new MeshBuilder();
  const hullStations: LoftStation[] = [
    { z: -2.28 * lenScale, yBot: 0.26, yTop: 0.44, wBot: halfW * 0.76, wTop: halfW * 0.78 }, // 前鼻唇
    { z: -2.05 * lenScale, yBot: 0.24, yTop: 0.56, wBot: halfW * 0.88, wTop: halfW * 0.88 }, // 前保上沿
    { z: -1.05 * lenScale, yBot: 0.22, yTop: beltY, wBot: halfW * 0.98, wTop: halfW * 0.96 }, // A柱根部 / 机盖后端
    { z: 0.0, yBot: 0.22, yTop: beltY + 0.03, wBot: halfW, wTop: halfW * 0.98 },            // 车门中腰线
    { z: 1.35 * lenScale, yBot: 0.24, yTop: beltY + 0.06, wBot: halfW * 0.98, wTop: halfW * 0.95 }, // 后翼子板肩线
    { z: 2.15 * lenScale, yBot: 0.28, yTop: beltY + 0.04, wBot: halfW * 0.86, wTop: halfW * 0.86 }, // 车尾箱盖
    { z: 2.26 * lenScale, yBot: 0.30, yTop: beltY - 0.06, wBot: halfW * 0.80, wTop: halfW * 0.80 }, // 后保险杠尾面
  ];
  loftStations(bodyMb, hullStations);

  // 上座舱车顶轮廓（内收 tumblehome 造型，形成鲜明汽车视觉特征）
  const roofStartZ = isCompact ? -0.25 : -0.34;
  const roofEndZ = isCompact ? 1.15 : 0.65;
  const cPillarEndZ = isCompact ? 1.78 : 1.55;
  const cabinHull: LoftStation[] = [
    { z: -1.02 * lenScale, yBot: beltY - 0.02, yTop: beltY + 0.03, wBot: halfW * 0.88, wTop: halfW * 0.84 },
    { z: roofStartZ * lenScale, yBot: beltY - 0.02, yTop: roofH, wBot: halfW * 0.86, wTop: halfW * 0.68 },
    { z: roofEndZ * lenScale, yBot: beltY - 0.02, yTop: roofH, wBot: halfW * 0.86, wTop: halfW * 0.68 },
    { z: cPillarEndZ * lenScale, yBot: beltY - 0.02, yTop: beltY + 0.05, wBot: halfW * 0.88, wTop: halfW * 0.82 },
  ];
  loftStations(bodyMb, cabinHull);

  // 4 个外扩轮眉（增强力量感与真实车体轮廓）
  const wheelZFront = -1.32 * lenScale;
  const wheelZRear = 1.32 * lenScale;
  for (const wz of [wheelZFront, wheelZRear]) {
    for (const side of [-1, 1]) {
      bodyMb.addTaperedBox(side * (halfW - 0.02), 0.52, wz, 0.14, 0.14, 0.28, 0.28, 0.92, 0, 0);
    }
  }

  // 运动小鸭尾扰流板（T2/T4 或普通尾唇）
  if (isSport) {
    bodyMb.addTaperedBox(0, beltY + 0.11, 2.08 * lenScale, halfW * 1.62, halfW * 1.54, 0.05, 0.07, 0.26, -0.02, 0.03);
  }

  // 2. 深色环绕式车窗玻璃带（比车顶框架略宽一点点凸出侧面/前后窗面，形成清晰 A/C 柱窗框）
  const glassMb = new MeshBuilder();
  const glassStations: LoftStation[] = [
    { z: -0.96 * lenScale, yBot: beltY + 0.03, yTop: beltY + 0.06, wBot: halfW * 0.82, wTop: halfW * 0.80 },
    { z: (roofStartZ + 0.06) * lenScale, yBot: beltY + 0.04, yTop: roofH - 0.05, wBot: halfW * 0.89, wTop: halfW * 0.66 },
    { z: (roofEndZ - 0.06) * lenScale, yBot: beltY + 0.04, yTop: roofH - 0.05, wBot: halfW * 0.89, wTop: halfW * 0.66 },
    { z: (cPillarEndZ - 0.06) * lenScale, yBot: beltY + 0.04, yTop: beltY + 0.07, wBot: halfW * 0.82, wTop: halfW * 0.78 },
  ];
  loftStations(glassMb, glassStations);

  // 3. 黑色运动下包围、前格栅、后扩散器与轮拱内衬
  const trimMb = new MeshBuilder();
  // 前唇扰流 + 前格栅
  trimMb.addTaperedBox(0, 0.21, -2.22 * lenScale, halfW * 1.48, halfW * 1.66, 0.08, 0.08, 0.28);
  trimMb.addTaperedBox(0, 0.36, -2.28 * lenScale, halfW * 1.05, halfW * 1.15, 0.15, 0.15, 0.06);
  // 两侧侧裙踏板
  for (const side of [-1, 1]) {
    trimMb.addTaperedBox(side * (halfW * 0.94), 0.20, 0, 0.10, 0.10, 0.08, 0.08, 1.85 * lenScale);
  }
  // 后下扩散器
  trimMb.addTaperedBox(0, 0.24, 2.22 * lenScale, halfW * 1.56, halfW * 1.44, 0.12, 0.10, 0.18);
  // 4 个轮拱深色内衬
  for (const wz of [wheelZFront, wheelZRear]) {
    for (const side of [-1, 1]) {
      trimMb.addTaperedBox(side * (halfW - 0.14), 0.38, wz, 0.24, 0.24, 0.44, 0.44, 0.82);
    }
  }

  const result: CarMeshSet = {
    bodyMesh: bodyMb.build(),
    glassMesh: glassMb.build(),
    trimMesh: trimMb.build(),
  };
  meshCache.set(tier, result);
  return result;
}
