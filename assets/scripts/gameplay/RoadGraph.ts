import type { POIConfigFile, ShortcutConfig } from '../data/ConfigTypes';

export interface RoadNodeData {
  id: string;
  gx: number;
  gz: number;
  x: number;
  z: number;
  neighbors: string[];
}

export interface PathPoint {
  x: number;
  z: number;
}

/**
 * 路口图与 A* 寻路器（第 5.2 节）：
 * - 支持 MVP 2x2 街区（3x3 路口节点）与 正式版 4x4 街区（5x5 路口节点）
 * - 支持合法近路加权边
 * - 纯数据结构，零引擎依赖，单次寻路 < 1ms
 */
export class RoadGraph {
  readonly nodes = new Map<string, RoadNodeData>();
  readonly blockSize: number;
  readonly roadWidth: number;
  readonly nodeGrid: number;
  readonly shortcuts: ShortcutConfig[];

  constructor(poiConfig: POIConfigFile, mode: 'mvp' | 'full') {
    const spec = poiConfig.cities[mode];
    this.blockSize = spec.blockSize;
    this.roadWidth = spec.roadWidth;
    this.nodeGrid = spec.nodeGrid;
    const halfSpan = ((spec.nodeGrid - 1) * spec.blockSize) / 2;

    for (let gx = 0; gx < spec.nodeGrid; gx++) {
      for (let gz = 0; gz < spec.nodeGrid; gz++) {
        const id = `n_${gx}_${gz}`;
        const x = -halfSpan + gx * spec.blockSize;
        const z = -halfSpan + gz * spec.blockSize;
        const neighbors: string[] = [];
        if (gx > 0) neighbors.push(`n_${gx - 1}_${gz}`);
        if (gx < spec.nodeGrid - 1) neighbors.push(`n_${gx + 1}_${gz}`);
        if (gz > 0) neighbors.push(`n_${gx}_${gz - 1}`);
        if (gz < spec.nodeGrid - 1) neighbors.push(`n_${gx}_${gz + 1}`);
        this.nodes.set(id, { id, gx, gz, x, z, neighbors });
      }
    }

    this.shortcuts = poiConfig.shortcuts.filter((s) => spec.shortcutIds.indexOf(s.id) >= 0);
    for (const sc of this.shortcuts) {
      const a = this.nodes.get(sc.fromNode);
      const b = this.nodes.get(sc.toNode);
      if (a && b) {
        if (a.neighbors.indexOf(b.id) < 0) a.neighbors.push(b.id);
        if (b.neighbors.indexOf(a.id) < 0) b.neighbors.push(a.id);
      }
    }
  }

  findNearestNode(x: number, z: number): RoadNodeData {
    let best: RoadNodeData | null = null;
    let bestDistSq = Infinity;
    for (const node of this.nodes.values()) {
      const dx = node.x - x;
      const dz = node.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = node;
      }
    }
    if (!best) throw new Error('RoadGraph is empty');
    return best;
  }

  private getEdgeShortcut(fromId: string, toId: string): ShortcutConfig | undefined {
    return this.shortcuts.find(
      (s) => (s.fromNode === fromId && s.toNode === toId) || (s.fromNode === toId && s.toNode === fromId)
    );
  }

  findPath(startX: number, startZ: number, endX: number, endZ: number): PathPoint[] {
    const startNode = this.findNearestNode(startX, startZ);
    const endNode = this.findNearestNode(endX, endZ);

    if (startNode.id === endNode.id) {
      return [
        { x: startX, z: startZ },
        { x: endX, z: endZ },
      ];
    }

    const open = new Set<string>([startNode.id]);
    const cameFrom = new Map<string, string>();
    const gScore = new Map<string, number>();
    const fScore = new Map<string, number>();

    gScore.set(startNode.id, 0);
    fScore.set(startNode.id, Math.hypot(endNode.x - startNode.x, endNode.z - startNode.z));

    while (open.size > 0) {
      let currentId = '';
      let bestF = Infinity;
      for (const id of open) {
        const f = fScore.get(id) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          currentId = id;
        }
      }

      if (currentId === endNode.id) {
        const nodeChain: RoadNodeData[] = [];
        let curr: string | undefined = currentId;
        while (curr) {
          const n = this.nodes.get(curr);
          if (n) nodeChain.unshift(n);
          curr = cameFrom.get(curr);
        }

        const points: PathPoint[] = [{ x: startX, z: startZ }];
        for (let i = 0; i < nodeChain.length; i++) {
          const node = nodeChain[i];
          if (i > 0) {
            const prev = nodeChain[i - 1];
            const sc = this.getEdgeShortcut(prev.id, node.id);
            if (sc) {
              const ordered = sc.fromNode === prev.id ? sc.waypoints : [...sc.waypoints].reverse();
              for (const wp of ordered) {
                points.push({ x: wp.x, z: wp.z });
              }
            }
          }
          points.push({ x: node.x, z: node.z });
        }
        points.push({ x: endX, z: endZ });
        return simplifyClosePoints(points);
      }

      open.delete(currentId);
      const current = this.nodes.get(currentId)!;

      for (const nbId of current.neighbors) {
        const nb = this.nodes.get(nbId);
        if (!nb) continue;
        const stepDist = Math.hypot(nb.x - current.x, nb.z - current.z);
        const tentativeG = (gScore.get(currentId) ?? Infinity) + stepDist;
        if (tentativeG < (gScore.get(nbId) ?? Infinity)) {
          cameFrom.set(nbId, currentId);
          gScore.set(nbId, tentativeG);
          const h = Math.hypot(endNode.x - nb.x, endNode.z - nb.z);
          fScore.set(nbId, tentativeG + h);
          open.add(nbId);
        }
      }
    }

    return [
      { x: startX, z: startZ },
      { x: endX, z: endZ },
    ];
  }
}

function simplifyClosePoints(pts: PathPoint[]): PathPoint[] {
  if (pts.length <= 2) return pts;
  const out: PathPoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].z - prev.z) > 2.5 || i === pts.length - 1) {
      out.push(pts[i]);
    }
  }
  return out;
}

export function computePathLengthMeters(pts: readonly PathPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  }
  return len;
}

export function distancePointToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 0.0001) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq));
  const projX = ax + t * vx;
  const projZ = az + t * vz;
  return Math.hypot(px - projX, pz - projZ);
}
