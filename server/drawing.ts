/** The pages open in the renderer. The thumbnail and the width of one page may be taken at the same time. */
export class Drawing {
  readonly #open = new Map<string, number>();

  has(id: string): boolean {
    return this.#open.has(id);
  }

  async during<T>(id: string, run: () => Promise<T>): Promise<T> {
    this.#open.set(id, (this.#open.get(id) ?? 0) + 1);
    try {
      return await run();
    } finally {
      const left = (this.#open.get(id) ?? 1) - 1;
      if (left) this.#open.set(id, left);
      else this.#open.delete(id);
    }
  }
}
