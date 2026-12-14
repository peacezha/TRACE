/** Duplicate-install-safe JSON and immutable-value helpers. @module @deepseek-ai/dsh-util-values */
/** A value that round-trips through JSON without loss. */
export type JsonValue = null | boolean | number | string | JsonValue[] | {
    [key: string]: JsonValue;
};
/**
 * Mark an unreachable closed-union branch.
 * @param value - impossible value; an unhandled typed variant fails at the call site.
 * @param context - optional switch-site label included in the failure message.
 * @returns never; a runtime value that escaped its type always throws.
 */
export declare function assertNever(value: never, context?: string): never;
/**
 * Test whether a value is a plain array or record from any JavaScript realm, such as an iframe:
 * an array whose prototype is a realm's intrinsic `Array.prototype`, which inherits that realm's
 * `Object.prototype`, or a non-array object whose prototype is `null` or a realm's intrinsic
 * `Object.prototype`. Class instances, built-in objects, and objects that inherit any other
 * prototype, which could supply `toJSON`, fail. Elements and property values are not inspected.
 * @param value - candidate value from any realm.
 * @returns whether the value is a plain array or a plain or null-prototype record.
 */
export declare function hasPlainPrototype(value: unknown): value is unknown[] | Record<string, unknown>;
/**
 * Validate and detach lossless JSON in one read per property.
 * @param value - candidate value to validate and detach.
 * @returns the detached snapshot, or `undefined` when the value is not losslessly JSON-serializable.
 */
export declare function snapshotJsonValue<T>(value: T): T | undefined;
/**
 * Test the same lossless JSON rules as {@link snapshotJsonValue} without detaching the value.
 * @param value - candidate value to test.
 * @returns whether the value survives a JSON round trip without loss.
 */
export declare function isJsonValue(value: unknown): boolean;
/**
 * Compare JSON-compatible values structurally.
 * @param a - one JSON-compatible value.
 * @param b - the other JSON-compatible value.
 * @returns whether both values contain the same JSON data.
 */
export declare function deepEqualJson(a: unknown, b: unknown): boolean;
/**
 * Deep-freeze an object graph in place while leaving live AbortSignal objects mutable.
 * @param value - value to freeze.
 * @returns the same value after every reachable enumerable child is frozen.
 */
export declare function deepFreeze<T>(value: T): T;
/**
 * Weak-key lookup with a strongly retained iterable set of associated values.
 *
 * Each value must belong to only one key. The container performs no automatic
 * cleanup; owners delete associations or clear the container at lifecycle end.
 */
export declare class WeakMapWithValues<Key extends object, Value> {
    private keys;
    private readonly valueSet;
    /** Live strongly retained values in insertion order. */
    readonly values: ReadonlySet<Value>;
    /**
     * Read the value associated with a key.
     * @param key - weakly held lookup key.
     * @returns the associated value, or absence.
     */
    get(key: Key): Value | undefined;
    /**
     * Test whether a key has an association.
     * @param key - weakly held lookup key.
     * @returns whether the key is present.
     */
    has(key: Key): boolean;
    /**
     * Associate one key with one caller-unique value.
     * @param key - weakly held lookup key.
     * @param value - strongly retained value that belongs to no other key.
     * @returns this container.
     */
    set(key: Key, value: Value): this;
    /**
     * Remove one association and its strongly retained value.
     * @param key - weakly held lookup key.
     * @returns whether an association was removed.
     */
    delete(key: Key): boolean;
    /** Remove every association and strongly retained value. */
    clear(): void;
}
export { readBrowserModel, readBrowserUserAgent } from './browser-user-agent.ts';
export { PartialArguments, type LengthReadOptions } from './partial-json.ts';
//# sourceMappingURL=index.d.ts.map