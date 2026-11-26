import { Node, instantiate } from 'cc';

/**
 * 轻量对象池管理器：用于社会车、行人、地面引导线片段等高频节点复用（第 8.3 / 12.1 节）
 */
export class PoolManager {
  private readonly pools = new Map<string, Node[]>();

  acquire(key: string, factory: () => Node): Node {
    const list = this.pools.get(key);
    let node: Node;
    if (list && list.length > 0) {
      node = list.pop()!;
    } else {
      node = factory();
    }
    node.active = true;
    return node;
  }

  acquireFromTemplate(key: string, template: Node): Node {
    return this.acquire(key, () => instantiate(template));
  }

  release(key: string, node: Node): void {
    node.active = false;
    node.removeFromParent();
    let list = this.pools.get(key);
    if (!list) {
      list = [];
      this.pools.set(key, list);
    }
    list.push(node);
  }

  prewarm(key: string, count: number, factory: () => Node): void {
    let list = this.pools.get(key);
    if (!list) {
      list = [];
      this.pools.set(key, list);
    }
    for (let i = 0; i < count; i++) {
      const node = factory();
      node.active = false;
      list.push(node);
    }
  }

  clearAll(): void {
    for (const list of this.pools.values()) {
      for (const node of list) {
        if (node.isValid) {
          node.destroy();
        }
      }
    }
    this.pools.clear();
  }

  getPooledCount(key: string): number {
    return this.pools.get(key)?.length ?? 0;
  }
}

export const PoolMgr = new PoolManager();
