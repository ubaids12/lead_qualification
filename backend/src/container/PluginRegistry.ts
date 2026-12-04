export class PluginRegistry {
  private readonly plugins = new Map<string, unknown>();

  public register<T>(name: string, instance: T): void {
    if (this.plugins.has(name)) {
      throw new Error(`Plugin "${name}" is already registered.`);
    }
    this.plugins.set(name, instance);
  }

  public get<T>(name: string): T {
    if (!this.plugins.has(name)) {
      throw new Error(`Plugin "${name}" is not registered.`);
    }
    return this.plugins.get(name) as T;
  }

  public has(name: string): boolean {
    return this.plugins.has(name);
  }

  public list(): string[] {
    return Array.from(this.plugins.keys());
  }
}
