import { PeerConnectOption, PeerOptions } from "peerjs";
/** The Standard Schema interface. */
interface StandardSchemaV1<Input = unknown, Output = Input> {
  /** The Standard Schema properties. */
  readonly "~standard": StandardSchemaV1.Props<Input, Output>;
}
declare namespace StandardSchemaV1 {
  /** The Standard Schema properties interface. */
  export interface Props<Input = unknown, Output = Input> {
    /** The version number of the standard. */
    readonly version: 1;
    /** The vendor name of the schema library. */
    readonly vendor: string;
    /** Validates unknown input values. */
    readonly validate: (value: unknown) => Result<Output> | Promise<Result<Output>>;
    /** Inferred types associated with the schema. */
    readonly types?: Types<Input, Output> | undefined;
  }
  /** The result interface of the validate function. */
  export type Result<Output> = SuccessResult<Output> | FailureResult;
  /** The result interface if validation succeeds. */
  export interface SuccessResult<Output> {
    /** The typed output value. */
    readonly value: Output;
    /** The non-existent issues. */
    readonly issues?: undefined;
  }
  /** The result interface if validation fails. */
  export interface FailureResult {
    /** The issues of failed validation. */
    readonly issues: ReadonlyArray<Issue>;
  }
  /** The issue interface of the failure output. */
  export interface Issue {
    /** The error message of the issue. */
    readonly message: string;
    /** The path of the issue, if any. */
    readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined;
  }
  /** The path segment interface of the issue. */
  export interface PathSegment {
    /** The key representing a path segment. */
    readonly key: PropertyKey;
  }
  /** The Standard Schema types interface. */
  export interface Types<Input = unknown, Output = Input> {
    /** The input type of the schema. */
    readonly input: Input;
    /** The output type of the schema. */
    readonly output: Output;
  }
  /** Infers the input type of a Standard Schema. */
  export type InferInput<Schema extends StandardSchemaV1> = NonNullable<Schema["~standard"]["types"]>["input"];
  /** Infers the output type of a Standard Schema. */
  export type InferOutput<Schema extends StandardSchemaV1> = NonNullable<Schema["~standard"]["types"]>["output"];
}
/** A type guard: `(value: unknown) => value is T`. */
type TypeGuard<T> = (value: unknown) => value is T;
/**
 * Checks a value received from the other peer: a type guard, or a
 * [Standard Schema](https://standardschema.dev/) such as a valibot, zod or ArkType schema.
 * Use {@link unchecked} to skip the check and only declare the type.
 */
type Validator<T = unknown> = TypeGuard<T> | StandardSchemaV1<unknown, T>;
/** The type that a validator guarantees. */
type InferValidator<V> = V extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<V> : V extends ((value: unknown) => value is infer T) ? T : never;
/** A request: what it takes and what it returns. */
interface RequestDefinition {
  readonly input: Validator<any>;
  readonly output: Validator<any>;
}
type RequestDefinitions = {
  readonly [path: string]: RequestDefinition;
};
type MessageDefinitions = {
  readonly [path: string]: Validator<any>;
};
/**
 * What one side sends and the other side receives: requests (answered by the receiver) and
 * one-way messages. Share it between both sides; it holds no handlers.
 */
interface Contract<R extends RequestDefinitions = RequestDefinitions, M extends MessageDefinitions = MessageDefinitions> {
  readonly requests: R;
  readonly messages: M;
}
/**
 * Defines a {@link Contract}. Types are inferred from the validators.
 *
 * ```ts
 * const toHost = defineContract({
 *   requests: {
 *     join: { input: v.object({ token: v.string() }), output: isJoinResult },
 *   },
 *   messages: {
 *     ack: unchecked<{ seq: number }>(),
 *   },
 * })
 * ```
 */
export declare function defineContract<R extends RequestDefinitions = {}, M extends MessageDefinitions = {}>(definition: {
  readonly requests?: R;
  readonly messages?: M;
}): Contract<R, M>;
/** A validator that accepts anything and only declares the type `T`. */
export declare function unchecked<T>(): TypeGuard<T>;
type RequestPath<C extends Contract> = keyof C["requests"] & string;
type RequestInput<C extends Contract, P extends RequestPath<C>> = InferValidator<C["requests"][P]["input"]>;
type RequestOutput<C extends Contract, P extends RequestPath<C>> = InferValidator<C["requests"][P]["output"]>;
type MessagePath<C extends Contract> = keyof C["messages"] & string;
type MessageData<C extends Contract, P extends MessagePath<C>> = InferValidator<C["messages"][P]>;
/** Handlers for the requests of a contract. Every request needs one. */
type RequestHandlers<C extends Contract, Context> = { readonly [P in RequestPath<C>]: (input: RequestInput<C, P>, context: Context) => RequestOutput<C, P> | PromiseLike<RequestOutput<C, P>>; };
/** Handlers for the one-way messages of a contract. Messages without a handler are ignored. */
type MessageHandlers<C extends Contract, Context> = { readonly [P in MessagePath<C>]?: (data: MessageData<C, P>, context: Context) => unknown; };
/** Handlers for what a peer receives. `requests` may be omitted when the contract has none. */
type Handlers<C extends Contract, Context> = ([RequestPath<C>] extends [never] ? {
  readonly requests?: RequestHandlers<C, Context>;
} : {
  readonly requests: RequestHandlers<C, Context>;
}) & {
  readonly messages?: MessageHandlers<C, Context>;
};
type ValidationResult<T> = {
  readonly ok: true;
  readonly value: T;
} | {
  readonly ok: false;
  readonly issues: ReadonlyArray<StandardSchemaV1.Issue>;
};
/**
 * Runs a validator. The result is synchronous unless the schema validates asynchronously, so that
 * messages keep their order when every validator is synchronous.
 */
export declare function validate<T>(validator: Validator<T>, value: unknown): ValidationResult<T> | Promise<ValidationResult<T>>;
/** A listener of one event. Every event carries a single payload. */
type Listener<T> = (payload: T) => void;
/**
 * A minimal typed event emitter without dependencies.
 *
 * - `on` returns a function that removes the listener.
 * - An exception thrown by a listener does not stop the other listeners; it is passed to
 *   {@link Emitter.handleListenerError} (which subclasses route to their logger).
 */
export declare class Emitter<Events extends object> {
  private readonly listeners;
  on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void;
  once<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void;
  off<K extends keyof Events>(event: K, listener: Listener<Events[K]>): void;
  protected emit<K extends keyof Events>(event: K, payload: Events[K]): void;
  protected handleListenerError(_error: unknown, _event: keyof Events): void;
}
/** Error types of PeerJS (`PeerError#type`). */
type PeerJsErrorType = "browser-incompatible" | "disconnected" | "invalid-id" | "invalid-key" | "network" | "peer-unavailable" | "ssl-unavailable" | "server-error" | "socket-error" | "socket-closed" | "unavailable-id" | "webrtc";
type ErrorCode = "timeout" | "closed" | "not-connected" | "destroyed" | "rejected" | "not-found" | "invalid-input" | "invalid-output" | "remote" | "retry-exhausted" | "version-mismatch" | "protocol-mismatch" | "unknown" | PeerJsErrorType;
/** Every error that the library throws, rejects with or emits. */
export declare class PeerTsError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string, options?: {
    cause?: unknown;
  });
}
/** The remote peer threw while handling the request. `cause` is copied if it is JSON-serializable. */
export declare class RemoteError extends PeerTsError {
  /** `name` of the error thrown on the remote peer. */
  readonly remoteName: string;
  constructor(remoteName: string, message: string, options?: {
    cause?: unknown;
  });
}
/** The remote peer refused the connection with `reason`. */
export declare class RejectedError extends PeerTsError {
  readonly reason: string;
  constructor(reason: string);
}
/** Shape of an error on the wire. */
interface WireError {
  readonly code: "remote" | "not-found" | "invalid-input";
  readonly name: string;
  readonly message: string;
  readonly cause?: unknown;
}
/**
 * Where the library writes its diagnostics. Nothing is written to `console` unless you pass it:
 *
 * ```ts
 * new ServerPeer({ ..., logger: console })
 * ```
 */
interface Logger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}
type AnyListener = (...args: any[]) => void;
/** The parts of PeerJS `DataConnection` that this library uses. */
interface DataConnectionLike {
  /** ID of the remote peer. */
  readonly peer: string;
  readonly connectionId: string;
  readonly metadata: unknown;
  readonly open: boolean;
  send(data: unknown): void | Promise<void>;
  close(options?: {
    flush?: boolean;
  }): void;
  on(event: string, listener: AnyListener): unknown;
  off(event: string, listener: AnyListener): unknown;
}
/** The parts of PeerJS `Peer` that this library uses. */
interface PeerLike {
  /** The registered ID (PeerJS clears it while disconnected). */
  readonly id: string | null | undefined;
  readonly open: boolean;
  readonly disconnected: boolean;
  readonly destroyed: boolean;
  connect(peerId: string, options?: PeerConnectOption): DataConnectionLike | undefined;
  reconnect(): void;
  destroy(): void;
  on(event: string, listener: AnyListener): unknown;
  off(event: string, listener: AnyListener): unknown;
}
/** Creates a PeerJS `Peer`. `id` is `undefined` when the signaling server should assign one. */
type PeerFactory = (id: string | undefined, options: PeerOptions) => PeerLike | Promise<PeerLike>;
/**
 * Creates a PeerJS `Peer`. PeerJS is imported on first use, so importing this library does not
 * touch browser-only globals (useful for SSR).
 */
export declare const createPeerJsPeer: PeerFactory;
/**
 * How to retry: wait `delays[n]` before the (n+1)-th attempt; the last delay repeats.
 * `maxAttempts` counts the attempts after the first failure (`Infinity` for no limit).
 */
interface RetryPolicy {
  readonly delays: readonly number[];
  readonly maxAttempts: number;
}
export declare const defaultRetryPolicy: RetryPolicy;
interface PingOptions {
  /** Milliseconds between pings. Default: 10000. */
  readonly interval?: number;
  /** Consecutive pings without a pong before the connection is closed. Default: 3. */
  readonly maxMissed?: number;
}
/** The application versions of both sides differ. */
interface VersionMismatch {
  /** `version` of this side. */
  readonly local: string;
  /** `version` of the remote side. */
  readonly remote: string;
  /** Peer ID of the remote side. */
  readonly remoteId: string;
}
/** Options shared by {@link ServerPeer} and {@link ClientPeer}. */
interface PeerBaseOptions<Out extends Contract, In extends Contract, Context> {
  /**
   * Version of the application (of its contracts). Both sides exchange it when connecting; when it
   * differs, `onVersionMismatch` decides whether to go on.
   */
  readonly version: string;
  /**
   * Called when the remote side has another `version`. Return `true` to go on (the versions are
   * compatible). Default: refuse, so the connection fails with `version-mismatch`.
   *
   * The {@link ServerPeer} checks before its `accept` hook and refuses with the reason
   * `version-mismatch` (a {@link RejectedError} on the client). If it goes on, the
   * {@link ClientPeer} checks too; refusing there closes the connection and `connect()` rejects with
   * the code `version-mismatch`.
   */
  readonly onVersionMismatch?: (mismatch: VersionMismatch) => boolean | PromiseLike<boolean>;
  /**
   * Tells the remote side why its data was refused, for development. Default: `false`.
   *
   * - `false`: a one-way message that fails validation or has an unknown path is dropped and only
   *   logged; the sender learns nothing. A request with invalid input is answered with the code
   *   `invalid-input` but without the validation issues.
   * - `true`: the sender of such a message gets an `error` event (`invalid-input` or `not-found`,
   *   with the issues as `cause`), and `invalid-input` responses include the issues.
   *
   * Keep it `false` when untrusted peers can connect: it answers whatever they send.
   */
  readonly verboseErrors?: boolean;
  /** What this peer sends (the other side's `receives`). */
  readonly sends: Out;
  /** What this peer receives (the other side's `sends`). */
  readonly receives: In;
  /** Handlers for what this peer receives. */
  readonly handlers: Handlers<In, Context>;
  /**
   * Peer ID to register with the signaling server. Omit to let the server assign one.
   * Once opened, the same ID is reused when the PeerJS `Peer` has to be recreated.
   */
  readonly id?: string;
  /** Passed to the PeerJS `Peer` constructor: signaling server, ICE servers (`config`), etc. */
  readonly peerOptions?: PeerOptions;
  /** Default timeout of `request` in milliseconds. Default: 5000. */
  readonly requestTimeout?: number;
  /** Timeout of opening the connection to the signaling server in milliseconds. Default: 10000. */
  readonly openTimeout?: number;
  /** Ping settings, or `false` to disable pings. */
  readonly ping?: PingOptions | false;
  /**
   * Close a connection whose ICE state stays `disconnected` this long (milliseconds).
   * Default: 5000.
   */
  readonly iceDisconnectedTimeout?: number;
  /**
   * Reconnection to the signaling server (and, for {@link ClientPeer}, to the remote peer), or
   * `false` to disable it. Default: 1s, 2s, 4s, 8s, then every 10s without limit.
   */
  readonly reconnect?: Partial<RetryPolicy> | false;
  /** Where to write diagnostics. Default: nowhere. */
  readonly logger?: Partial<Logger>;
  /** Creates the PeerJS `Peer`. Replace it to use a fake in tests. */
  readonly createPeer?: PeerFactory;
}
interface ConnectionTimings {
  readonly requestTimeout: number;
  readonly pingInterval: number | null;
  readonly pingMaxMissed: number;
  readonly iceDisconnectedTimeout: number;
}
/** What each side tells the other when connecting: the wire format and the application version. */
interface Handshake {
  readonly protocol: number;
  readonly version: string;
}
/** Messages exchanged over a DataConnection. Not part of the public API. */
type WireMessage = {
  readonly type: "request";
  readonly id: number;
  readonly path: string;
  readonly data: unknown;
} | {
  readonly type: "response";
  readonly id: number;
  readonly ok: true;
  readonly data: unknown;
} | {
  readonly type: "response";
  readonly id: number;
  readonly ok: false;
  readonly error: WireError;
} | {
  readonly type: "message";
  readonly path: string;
  readonly data: unknown;
} | {
  readonly type: "ping";
  readonly id: number;
} | {
  readonly type: "pong";
  readonly id: number;
} | {
  readonly type: "accept";
  readonly protocol?: number;
  readonly version?: string;
} | {
  readonly type: "message-error";
  readonly path: string;
  readonly error: WireError;
} | {
  readonly type: "reject";
  readonly reason: string;
} | {
  readonly type: "close";
  readonly reason?: string;
};
type ConnectionState = "connecting" | "open" | "closed";
type CloseCode = "local" | "remote" | "rejected" | "ping-timeout" | "lost" | "timeout" | "error";
interface CloseInfo {
  readonly code: CloseCode;
  /** The reason given to `close(reason)` or sent by the remote side. */
  readonly reason?: string;
  readonly error?: PeerTsError;
}
interface ConnectionEvents {
  open: undefined;
  close: CloseInfo;
  ping: {
    readonly rtt: number;
  };
  /**
   * The remote side refused a one-way message sent through this connection (`invalid-input` or
   * `not-found`). Only emitted when the remote side has `verboseErrors`.
   */
  error: {
    readonly error: PeerTsError;
  };
}
interface RequestOptions {
  /** Timeout in milliseconds. Defaults to the peer's `requestTimeout`. */
  readonly timeout?: number;
}
/** The context given to handlers: the connection that the request or message came through. */
interface HandlerContext<Out extends Contract, In extends Contract> {
  readonly connection: Connection<Out, In>;
}
type AnyHandler = (data: unknown, context: unknown) => unknown;
/** @internal */
interface ConnectionInit {
  readonly dataConnection: DataConnectionLike;
  readonly state: "connecting" | "open";
  readonly sends: Contract;
  readonly receives: Contract;
  readonly handlers: {
    readonly requests?: Readonly<Record<string, AnyHandler>>;
    readonly messages?: Readonly<Record<string, AnyHandler | undefined>>;
  };
  readonly timings: ConnectionTimings;
  readonly logger: Logger;
  readonly verboseErrors: boolean;
}
/**
 * One connection to a remote peer. Obtain it from {@link ServerPeer} or {@link ClientPeer};
 * it is not constructed directly.
 *
 * `Out` is what this side sends and `In` is what it receives.
 */
declare class Connection<Out extends Contract = Contract, In extends Contract = Contract> extends Emitter<ConnectionEvents> {
  /** ID of this connection (PeerJS `connectionId`). */
  readonly id: string;
  /** Peer ID of the remote side. Use it as an address only; it does not identify a device. */
  readonly remoteId: string;
  /** `metadata` given by the side that initiated the connection. */
  readonly metadata: unknown;
  private currentState;
  private acceptedHandshake;
  private info;
  private lastRtt;
  private lastId;
  private readonly pending;
  private readonly pings;
  private readonly openWaiters;
  private intervalPing;
  private missedPings;
  private pingTimer;
  private iceTimer;
  private inbox;
  private readonly unsubscribe;
  private readonly dataConnection;
  private readonly init;
  /** @internal Use {@link ServerPeer} or {@link ClientPeer}. */
  constructor(init: ConnectionInit);
  get state(): ConnectionState;
  /**
   * @internal The handshake that the accepting side sent with `accept` (fields are missing if it
   * did not send them).
   */
  get remoteHandshake(): {
    readonly protocol?: number;
    readonly version?: string;
  };
  /** Why the connection closed; `undefined` while it is not closed. */
  get closeInfo(): CloseInfo | undefined;
  /** The last measured round-trip time in milliseconds. */
  get rtt(): number | undefined;
  /** Sends a request and resolves with the validated response. */
  request<P extends RequestPath<Out>>(path: P, input: RequestInput<Out, P>, options?: RequestOptions): Promise<RequestOutput<Out, P>>;
  /** Sends a one-way message. Throws if the connection is not open. */
  send<P extends MessagePath<Out>>(path: P, data: MessageData<Out, P>): void;
  /** Measures the round-trip time in milliseconds. */
  ping(options?: RequestOptions): Promise<number>;
  /** Closes the connection. The remote side receives `reason` and does not reconnect. */
  close(reason?: string): void;
  /** @internal Resolves when the remote side accepts the connection. */
  waitOpen(timeout: number): Promise<void>;
  /** @internal Closes the connection because of `error`. */
  fail(error: PeerTsError): void;
  /** @internal Sends a control message (used for `accept`). */
  sendControl(message: WireMessage): void;
  protected override handleListenerError(error: unknown, event: keyof ConnectionEvents): void;
  private requestUntyped;
  private receive;
  private onAccept;
  private onRequest;
  private onResponse;
  private onMessage;
  /**
   * Validates and then calls `next`, keeping the arrival order of requests and messages even when
   * a schema validates asynchronously. Handlers themselves run concurrently.
   */
  private inOrder;
  private trackInbox;
  /**
   * Sends the output of a handler. If it cannot be sent (a value the serializer rejects, such as a
   * `Map`), sends an error instead so that the caller does not wait for its timeout.
   */
  private respond;
  /**
   * Tells the sender that a one-way message was refused, only with `verboseErrors`. Otherwise the
   * message is dropped silently, so that a malicious peer learns nothing.
   */
  private refuseMessage;
  private respondError;
  private context;
  private startPing;
  private onPong;
  private onDataConnectionError;
  private onIceStateChanged;
  private finish;
  private notOpenError;
  private assertOpen;
  private nextId;
  private write;
  private writeQuietly;
}
/**
 * State of the connection to the signaling server.
 *
 * - `idle`: not opened yet, or the first attempt failed (call `open()` again)
 * - `opening`: the first attempt is in progress
 * - `open`: registered with the signaling server
 * - `reconnecting`: lost after having been open; retrying with the same ID
 * - `closed`: destroyed, or gave up (a fatal error or the retry policy)
 */
type SignalingStatus = "idle" | "opening" | "open" | "reconnecting" | "closed";
interface PeerSessionConfig {
  readonly id: string | undefined;
  readonly peerOptions: PeerOptions;
  readonly createPeer: PeerFactory;
  readonly retry: RetryPolicy | null;
  readonly openTimeout: number;
  readonly logger: Logger;
}
interface PeerSessionCallbacks {
  onOpen(id: string): void;
  onStatus(status: SignalingStatus): void;
  onConnection(dataConnection: DataConnectionLike): void;
  onError(error: PeerTsError, fatal: boolean): void;
}
/**
 * Owns the PeerJS `Peer`: opens it, reconnects to the signaling server, and recreates the `Peer`
 * with the same ID when PeerJS has destroyed it. Callers keep their subscriptions on the wrapper,
 * so recreating the `Peer` is invisible to them.
 *
 * @internal
 */
declare class PeerSession {
  private readonly config;
  private readonly callbacks;
  private currentId;
  private currentStatus;
  private current;
  private everOpened;
  private attempt;
  private retryTimer;
  private openTimer;
  private waiters;
  private detach;
  constructor(config: PeerSessionConfig, callbacks: PeerSessionCallbacks);
  /** The peer ID. Kept while reconnecting. */
  get id(): string | undefined;
  get status(): SignalingStatus;
  /** The PeerJS `Peer` while it is open. */
  get peer(): PeerLike | null;
  /** Opens the connection to the signaling server (or waits for the reconnection) and returns the ID. */
  open(): Promise<string>;
  /** Waits for the ongoing reconnection, up to `openTimeout`. The reconnection itself goes on. */
  private waitReconnection;
  destroy(): void;
  private createPeer;
  private onPeerOpen;
  private onPeerError;
  /** The current `Peer` is gone (destroyed or failed to be created). */
  private onAttemptFailed;
  private failFirstAttempt;
  private scheduleRetry;
  private close;
  private startOpenTimer;
  private clearOpenTimer;
  private detachPeer;
  private disposePeer;
  private setStatus;
}
/** Events common to {@link ServerPeer} and {@link ClientPeer}. */
interface PeerEvents<Out extends Contract, In extends Contract> {
  /** Registered with the signaling server (also after a reconnection). */
  open: {
    readonly id: string;
  };
  /** The state of the connection to the signaling server changed. */
  signaling: {
    readonly status: SignalingStatus;
  };
  /**
   * Something went wrong. `fatal` means the peer cannot be used any more (for example an invalid
   * ID, an unsupported browser, or the reconnection policy gave up).
   */
  error: {
    readonly error: PeerTsError;
    readonly fatal: boolean;
    /** The connection concerned, when the error is about one (such as a refused message). */
    readonly connection?: Connection<Out, In>;
  };
  /** A periodic ping measured the round-trip time of a connection. */
  ping: {
    readonly connection: Connection<Out, In>;
    readonly rtt: number;
  };
}
/** @internal The common part of {@link ServerPeer} and {@link ClientPeer}. */
declare abstract class PeerBase<Out extends Contract, In extends Contract, Events extends PeerEvents<Out, In>> extends Emitter<Events> {
  protected readonly session: PeerSession;
  protected readonly logger: Logger;
  protected readonly timings: ConnectionTimings;
  protected readonly retry: RetryPolicy | null;
  protected destroyed: boolean;
  /** What this side tells the remote side when connecting. */
  protected readonly handshake: Handshake;
  private readonly onVersionMismatch;
  private readonly connectionInit;
  protected constructor(options: PeerBaseOptions<Out, In, HandlerContext<Out, In>>);
  /** The peer ID; `undefined` until it is opened when the signaling server assigns it. */
  get id(): string | undefined;
  /** State of the connection to the signaling server. */
  get signalingStatus(): SignalingStatus;
  /** Registers with the signaling server and resolves with the peer ID. */
  open(): Promise<string>;
  protected createConnection(dataConnection: DataConnectionLike, state: "connecting" | "open"): Connection<Out, In>;
  /**
   * Checks the remote handshake. Returns `null` to go on, or the error code that refuses the
   * connection: `protocol-mismatch` (always refused) or `version-mismatch` (unless
   * `onVersionMismatch` allows it).
   */
  protected checkHandshake(remote: Partial<Handshake> | null, remoteId: string): Promise<"protocol-mismatch" | "version-mismatch" | null>;
  protected abstract handleDataConnection(dataConnection: DataConnectionLike): void;
  protected handleSessionError(error: PeerTsError, fatal: boolean): void;
  protected emitPeerEvent<K extends keyof PeerEvents<Out, In>>(event: K, payload: PeerEvents<Out, In>[K]): void;
  protected override handleListenerError(error: unknown, event: keyof Events): void;
}
/**
 * - `idle`: not connected and not trying
 * - `connecting`: `connect()` is in progress
 * - `connected`: connected and accepted
 * - `reconnecting`: the connection was lost; retrying according to `reconnect`
 * - `destroyed`: `destroy()` was called
 */
type ClientState = "idle" | "connecting" | "connected" | "reconnecting" | "destroyed";
interface ClientPeerOptions<Out extends Contract, In extends Contract> extends PeerBaseOptions<Out, In, HandlerContext<Out, In>> {
  /** Timeout of one connection attempt (open + accepted), in milliseconds. Default: 10000. */
  readonly connectTimeout?: number;
  /**
   * Passed to PeerJS `connect`. Default: `{ reliable: true }` (an ordered, reliable channel;
   * PeerJS itself defaults to an unordered one).
   */
  readonly connectOptions?: Omit<PeerConnectOption, "metadata">;
}
interface ConnectOptions {
  /** Sent to the remote side, which can check it in its `accept` hook. */
  readonly metadata?: unknown;
}
interface ClientPeerEvents<Out extends Contract, In extends Contract> extends PeerEvents<Out, In> {
  /** `state` changed. */
  state: {
    readonly state: ClientState;
  };
  /** Connected and accepted (also after a reconnection). */
  connect: {
    readonly connection: Connection<Out, In>;
  };
  /** The connection closed. `reconnecting` tells whether a reconnection follows. */
  disconnect: {
    readonly connection: Connection<Out, In>;
    readonly info: CloseInfo;
    readonly reconnecting: boolean;
  };
  /** A reconnection attempt is scheduled after `delay` milliseconds. `attempt` starts at 1. */
  reconnecting: {
    readonly attempt: number;
    readonly delay: number;
  };
}
/**
 * The side that connects to a {@link ServerPeer}. Keeps one connection and reconnects when it is
 * lost unexpectedly.
 *
 * ```ts
 * const guest = new ClientPeer({ sends: toHost, receives: toGuest, handlers: { messages: { … } } })
 * await guest.connect(hostId, { metadata: { token } })
 * const { seat } = await guest.request('join', { name: 'Alice' })
 * ```
 */
export declare class ClientPeer<Out extends Contract, In extends Contract> extends PeerBase<Out, In, ClientPeerEvents<Out, In>> {
  private currentState;
  private current;
  private pending;
  private target;
  /** Incremented by every `connect`, `disconnect` and `destroy` to cancel older attempts. */
  private generation;
  private retryTimer;
  private readonly options;
  constructor(options: ClientPeerOptions<Out, In>);
  get state(): ClientState;
  /** The open connection, if any. */
  get connection(): Connection<Out, In> | null;
  /**
   * Connects to `remoteId` and resolves when the remote side accepts. An existing connection is
   * closed first. Rejects with {@link RejectedError} when the remote side refuses.
   */
  connect(remoteId: string, options?: ConnectOptions): Promise<Connection<Out, In>>;
  /** Closes the connection (sending `reason`) and stops reconnecting. */
  disconnect(reason?: string): void;
  /** Sends a request through the current connection. */
  request<P extends RequestPath<Out>>(path: P, input: RequestInput<Out, P>, options?: RequestOptions): Promise<RequestOutput<Out, P>>;
  /** Sends a one-way message through the current connection. Throws if not connected. */
  send<P extends MessagePath<Out>>(path: P, data: MessageData<Out, P>): void;
  /** Closes the connection (sending `reason`) and the peer. The instance cannot be reused. */
  destroy(reason?: string): void;
  protected handleDataConnection(dataConnection: DataConnectionLike): void;
  protected override handleSessionError(error: PeerTsError, fatal: boolean): void;
  /** One connection attempt to the current target. */
  private attempt;
  private onClose;
  private scheduleReconnect;
  /** Cancels the attempt in progress, the scheduled reconnection and the current connection. */
  private cancel;
  private assertCurrent;
  private setState;
}
/** Reasons that the library itself uses to refuse a connection. */
export declare const RejectReasons: {
  /** `maxConnections` is reached. */
  readonly maxConnections: "max-connections";
  /** The `accept` hook threw. */
  readonly acceptError: "accept-error";
  /** The `accept` hook returned `false`. */
  readonly rejected: "rejected";
  /** The application versions differ and `onVersionMismatch` did not allow it. */
  readonly versionMismatch: "version-mismatch";
  /** The client uses another wire format (another major version of this library). */
  readonly protocolMismatch: "protocol-mismatch";
};
/** A connection that is waiting to be accepted. */
interface ConnectionRequest {
  /** Peer ID of the remote side. */
  readonly remoteId: string;
  readonly connectionId: string;
  /** `metadata` given by the remote side to `ClientPeer#connect` (an invitation token, a version…). */
  readonly metadata: unknown;
}
/**
 * `true` accepts the connection. `false` or `{ reject: reason }` refuses it; the remote side
 * receives `reason` before the connection closes.
 */
type AcceptDecision = boolean | {
  readonly reject: string;
};
interface ServerPeerOptions<Out extends Contract, In extends Contract> extends PeerBaseOptions<Out, In, HandlerContext<Out, In>> {
  /** Decides whether to accept a connection. Default: accept everything. */
  readonly accept?: (request: ConnectionRequest) => AcceptDecision | PromiseLike<AcceptDecision>;
  /** Maximum number of connections. Default: no limit. */
  readonly maxConnections?: number;
  /** How long to wait for an accepted DataConnection to open, in milliseconds. Default: 10000. */
  readonly connectTimeout?: number;
}
interface ServerPeerEvents<Out extends Contract, In extends Contract> extends PeerEvents<Out, In> {
  /** A connection was accepted and is open. */
  connection: {
    readonly connection: Connection<Out, In>;
  };
  /** An accepted connection closed. */
  disconnect: {
    readonly connection: Connection<Out, In>;
    readonly info: CloseInfo;
  };
  /** A connection was refused. */
  reject: {
    readonly request: ConnectionRequest;
    readonly reason: string;
  };
}
interface BroadcastOptions {
  /** Connections to skip. */
  readonly except?: ConnectionRef | readonly ConnectionRef[];
}
/** Anything with the `id` of a connection, such as a {@link Connection}. */
interface ConnectionRef {
  readonly id: string;
}
/**
 * The side that accepts connections (the host of a star topology).
 *
 * ```ts
 * const host = new ServerPeer({
 *   sends: toGuest,
 *   receives: toHost,
 *   handlers: { requests: { join: (input, { connection }) => ({ seat: 1 }) } },
 *   id: 'my-fixed-id',
 *   accept: ({ metadata }) => (isValidToken(metadata) ? true : { reject: 'invalid-token' }),
 * })
 * await host.open()
 * ```
 */
export declare class ServerPeer<Out extends Contract, In extends Contract> extends PeerBase<Out, In, ServerPeerEvents<Out, In>> {
  private readonly connectionMap;
  private reserved;
  private readonly options;
  constructor(options: ServerPeerOptions<Out, In>);
  /** The open connections. */
  get connections(): readonly Connection<Out, In>[];
  /** Sends a request through `connection`. Same as `connection.request(...)`. */
  request<P extends RequestPath<Out>>(connection: Connection<Out, In>, path: P, input: RequestInput<Out, P>, options?: RequestOptions): Promise<RequestOutput<Out, P>>;
  /** Sends a request to every connection and collects the results. */
  requestAll<P extends RequestPath<Out>>(path: P, input: RequestInput<Out, P>, options?: RequestOptions & BroadcastOptions): Promise<Map<Connection<Out, In>, PromiseSettledResult<RequestOutput<Out, P>>>>;
  /** Sends a one-way message to every connection. Failures are logged, not thrown. */
  broadcast<P extends MessagePath<Out>>(path: P, data: MessageData<Out, P>, options?: BroadcastOptions): void;
  /** Closes every connection (sending `reason`) and the peer. The instance cannot be reused. */
  destroy(reason?: string): void;
  protected handleDataConnection(dataConnection: DataConnectionLike): void;
  private admit;
  /** Runs the accept hook. Returns `null` to accept, or the reason to refuse. */
  private decide;
  /** Waits for the DataConnection to open, then sends the reason and closes it. */
  private refuse;
  private waitOpen;
  private targets;
}
export type { AcceptDecision, BroadcastOptions, ClientPeerEvents, ClientPeerOptions, ClientState, CloseCode, CloseInfo, ConnectOptions, Connection, ConnectionEvents, ConnectionRef, ConnectionRequest, ConnectionState, Contract, DataConnectionLike, ErrorCode, HandlerContext, Handlers, InferValidator, Listener, Logger, MessageData, MessageDefinitions, MessageHandlers, MessagePath, PeerBaseOptions, PeerEvents, PeerFactory, PeerJsErrorType, PeerLike, PingOptions, RequestDefinition, RequestDefinitions, RequestHandlers, RequestInput, RequestOptions, RequestOutput, RequestPath, RetryPolicy, ServerPeerEvents, ServerPeerOptions, SignalingStatus, StandardSchemaV1, TypeGuard, ValidationResult, Validator, VersionMismatch };
//# sourceMappingURL=index.d.ts.map