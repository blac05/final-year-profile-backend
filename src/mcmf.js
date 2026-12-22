// Min-cost max-flow using successive shortest paths (SPFA).
// Integer costs only, so results are exact and reproducible.

class MinCostFlow {
  constructor(n) {
    this.n = n;
    this.graph = Array.from({ length: n }, () => []);
    this.edges = [];
  }

  // Returns the id of the forward edge. Its reverse edge is id ^ 1.
  addEdge(from, to, cap, cost) {
    const id = this.edges.length;
    this.edges.push({ from, to, cap, cost, orig: cap });
    this.edges.push({ from: to, to: from, cap: 0, cost: -cost, orig: 0 });
    this.graph[from].push(id);
    this.graph[to].push(id + 1);
    return id;
  }

  flowOn(id) {
    return this.edges[id].orig - this.edges[id].cap;
  }

  run(source, sink, maxFlow = Infinity) {
    let flow = 0;
    let cost = 0;
    const INF = Number.MAX_SAFE_INTEGER;
    while (flow < maxFlow) {
      const dist = new Array(this.n).fill(INF);
      const inQueue = new Array(this.n).fill(false);
      const prevEdge = new Array(this.n).fill(-1);
      dist[source] = 0;
      const queue = [source];
      let head = 0;
      while (head < queue.length) {
        const u = queue[head++];
        inQueue[u] = false;
        for (const id of this.graph[u]) {
          const e = this.edges[id];
          if (e.cap > 0 && dist[u] + e.cost < dist[e.to]) {
            dist[e.to] = dist[u] + e.cost;
            prevEdge[e.to] = id;
            if (!inQueue[e.to]) {
              inQueue[e.to] = true;
              queue.push(e.to);
            }
          }
        }
      }
      if (dist[sink] === INF) break;

      let push = maxFlow - flow;
      for (let v = sink; v !== source; v = this.edges[prevEdge[v]].from) {
        push = Math.min(push, this.edges[prevEdge[v]].cap);
      }
      for (let v = sink; v !== source; v = this.edges[prevEdge[v]].from) {
        const id = prevEdge[v];
        this.edges[id].cap -= push;
        this.edges[id ^ 1].cap += push;
      }
      flow += push;
      cost += push * dist[sink];
    }
    return { flow, cost };
  }
}

module.exports = { MinCostFlow };
