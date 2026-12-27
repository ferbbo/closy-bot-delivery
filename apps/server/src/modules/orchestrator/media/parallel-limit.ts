/** Runs a few works at once. The rest wait, and start in the order in which they were asked for. */
export class ParallelLimit {
  private readonly waiting: (() => void)[] = [];
  private running = 0;

  constructor(private readonly most: number) {}

  async run<Value>(work: () => Promise<Value>): Promise<Value> {
    if (this.running < this.most) {
      this.running += 1;
    } else {
      // Whoever ends gives its place directly: nobody new can take it in between.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) {
        next();
      } else {
        this.running -= 1;
      }
    }
  }
}
