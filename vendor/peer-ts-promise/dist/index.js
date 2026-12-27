// src/contract.ts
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
function defineContract(definition) {
	return {
		requests: definition.requests ?? {},
		messages: definition.messages ?? {}
	};
}
/** A validator that accepts anything and only declares the type `T`. */
function unchecked() {
	return (_value) => true;
}
/**
* Runs a validator. The result is synchronous unless the schema validates asynchronously, so that
* messages keep their order when every validator is synchronous.
*/
function validate(validator, value) {
	if (isStandardSchema(validator)) {
		const result = validator["~standard"].validate(value);
		return result instanceof Promise ? result.then(fromStandardResult) : fromStandardResult(result);
	}
	return validator(value) ? {
		ok: true,
		value
	} : {
		ok: false,
		issues: [{ message: "The type guard returned false." }]
	};
}
function isStandardSchema(validator) {
	return "~standard" in validator;
}
function fromStandardResult(result) {
	return result.issues === void 0 ? {
		ok: true,
		value: result.value
	} : {
		ok: false,
		issues: result.issues
	};
}
// src/emitter.ts
/**
* A minimal typed event emitter without dependencies.
*
* - `on` returns a function that removes the listener.
* - An exception thrown by a listener does not stop the other listeners; it is passed to
*   {@link Emitter.handleListenerError} (which subclasses route to their logger).
*/
var Emitter = class {
	listeners = /* @__PURE__ */ new Map();
	on(event, listener) {
		let set = this.listeners.get(event);
		if (set === void 0) {
			set = /* @__PURE__ */ new Set();
			this.listeners.set(event, set);
		}
		set.add(listener);
		return () => this.off(event, listener);
	}
	once(event, listener) {
		const off = this.on(event, (payload) => {
			off();
			listener(payload);
		});
		return off;
	}
	off(event, listener) {
		this.listeners.get(event)?.delete(listener);
	}
	emit(event, payload) {
		const set = this.listeners.get(event);
		if (set === void 0) return;
		for (const listener of Array.from(set)) try {
			listener(payload);
		} catch (error) {
			this.handleListenerError(error, event);
		}
	}
	handleListenerError(_error, _event) {}
};
// src/errors.ts
const peerJsErrorTypes = /* @__PURE__ */ new Set([
	"browser-incompatible",
	"disconnected",
	"invalid-id",
	"invalid-key",
	"network",
	"peer-unavailable",
	"ssl-unavailable",
	"server-error",
	"socket-error",
	"socket-closed",
	"unavailable-id",
	"webrtc"
]);
/** Every error that the library throws, rejects with or emits. */
var PeerTsError = class extends Error {
	code;
	constructor(code, message, options) {
		super(message, options);
		this.name = "PeerTsError";
		this.code = code;
	}
};
/** The remote peer threw while handling the request. `cause` is copied if it is JSON-serializable. */
var RemoteError = class extends PeerTsError {
	/** `name` of the error thrown on the remote peer. */
	remoteName;
	constructor(remoteName, message, options) {
		super("remote", message, options);
		this.name = "RemoteError";
		this.remoteName = remoteName;
	}
};
/** The remote peer refused the connection with `reason`. */
var RejectedError = class extends PeerTsError {
	reason;
	constructor(reason) {
		super("rejected", `Connection rejected: ${reason}`);
		this.name = "RejectedError";
		this.reason = reason;
	}
};
function isWireError(value) {
	return isRecord(value) && (value["code"] === "remote" || value["code"] === "not-found" || value["code"] === "invalid-input") && typeof value["name"] === "string" && typeof value["message"] === "string";
}
/** Serializes anything thrown by a handler. The stack is not sent. */
function toWireError(error) {
	if (error instanceof PeerTsError && (error.code === "not-found" || error.code === "invalid-input")) return withCause({
		code: error.code,
		name: error.name,
		message: error.message
	}, error.cause);
	if (error instanceof Error) return withCause({
		code: "remote",
		name: error.name,
		message: error.message
	}, error.cause);
	return {
		code: "remote",
		name: "UnknownError",
		message: String(error)
	};
}
function fromWireError(error) {
	const options = error.cause === void 0 ? void 0 : { cause: error.cause };
	return error.code === "remote" ? new RemoteError(error.name, error.message, options) : new PeerTsError(error.code, error.message, options);
}
/** Converts a PeerJS `PeerError` (or anything else PeerJS emits) to a {@link PeerTsError}. */
function fromPeerJsError(error) {
	const type = isRecord(error) && typeof error["type"] === "string" ? error["type"] : void 0;
	const message = error instanceof Error ? error.message : String(error);
	return new PeerTsError(type !== void 0 && peerJsErrorTypes.has(type) ? type : "unknown", message, { cause: error });
}
function isRecord(value) {
	return typeof value === "object" && value !== null;
}
function withCause(error, cause) {
	const safe = toJsonValue(cause);
	return safe === void 0 ? error : {
		...error,
		cause: safe
	};
}
function toJsonValue(value) {
	if (value === void 0) return;
	try {
		const json = JSON.stringify(value);
		return json === void 0 ? void 0 : JSON.parse(json);
	} catch {
		return;
	}
}
// src/options.ts
const defaultRetryPolicy = {
	delays: [
		1e3,
		2e3,
		4e3,
		8e3,
		1e4
	],
	maxAttempts: Number.POSITIVE_INFINITY
};
/** Returns the delay before attempt `attempt` (0-based), or `null` when the policy gives up. */
function retryDelay(policy, attempt) {
	if (attempt >= policy.maxAttempts || policy.delays.length === 0) return null;
	return policy.delays[Math.min(attempt, policy.delays.length - 1)];
}
function resolveTimings(options) {
	const ping = options.ping === false ? null : options.ping ?? {};
	return {
		requestTimeout: options.requestTimeout ?? 5e3,
		pingInterval: ping === null ? null : ping.interval ?? 1e4,
		pingMaxMissed: ping?.maxMissed ?? 3,
		iceDisconnectedTimeout: options.iceDisconnectedTimeout ?? 5e3
	};
}
function resolveRetryPolicy(policy) {
	return policy === false ? null : {
		...defaultRetryPolicy,
		...policy
	};
}
/** How long a closing side waits for the remote side to close the channel. */
const closeGracePeriod = 1e3;
// src/peerjs.ts
/**
* Creates a PeerJS `Peer`. PeerJS is imported on first use, so importing this library does not
* touch browser-only globals (useful for SSR).
*/
const createPeerJsPeer = async (id, options) => {
	const { Peer } = await import("peerjs");
	return id === void 0 ? new Peer(options) : new Peer(id, options);
};
/** Subscribes to an event of a PeerJS object and returns the unsubscribe function. */
function listen(target, event, listener) {
	target.on(event, listener);
	return () => {
		target.off(event, listener);
	};
}
// src/wire.ts
/** Key of the handshake in the PeerJS `metadata` of a connection. */
const handshakeKey = "peer-ts-promise";
/** The PeerJS `metadata` sent by the connecting side: the handshake and the user's metadata. */
function wrapMetadata(handshake, metadata) {
	return metadata === void 0 ? { [handshakeKey]: handshake } : {
		[handshakeKey]: handshake,
		metadata
	};
}
/** Splits the PeerJS `metadata` into the handshake (`null` if missing) and the user's metadata. */
function unwrapMetadata(raw) {
	if (!isRecord(raw)) return {
		handshake: null,
		metadata: raw
	};
	const handshake = raw[handshakeKey];
	return isHandshake(handshake) ? {
		handshake,
		metadata: raw["metadata"]
	} : {
		handshake: null,
		metadata: raw
	};
}
function isHandshake(value) {
	return isRecord(value) && isId(value["protocol"]) && typeof value["version"] === "string";
}
/**
* Returns `null` for anything that is not a well-formed {@link WireMessage}.
* Binary data in `raw` is restored to `ArrayBuffer` in place (see {@link restoreBinary}).
*/
function parseWireMessage(raw) {
	const value = restoreBinary(raw);
	if (!isRecord(value)) return null;
	switch (value["type"]) {
		case "request": return isId(value["id"]) && typeof value["path"] === "string" && "data" in value ? {
			type: "request",
			id: value["id"],
			path: value["path"],
			data: value["data"]
		} : null;
		case "response":
			if (!isId(value["id"])) return null;
			if (value["ok"] === true) return {
				type: "response",
				id: value["id"],
				ok: true,
				data: value["data"]
			};
			return value["ok"] === false && isWireError(value["error"]) ? {
				type: "response",
				id: value["id"],
				ok: false,
				error: value["error"]
			} : null;
		case "message": return typeof value["path"] === "string" && "data" in value ? {
			type: "message",
			path: value["path"],
			data: value["data"]
		} : null;
		case "ping":
		case "pong": return isId(value["id"]) ? {
			type: value["type"],
			id: value["id"]
		} : null;
		case "accept": return {
			type: "accept",
			...isId(value["protocol"]) ? { protocol: value["protocol"] } : {},
			...typeof value["version"] === "string" ? { version: value["version"] } : {}
		};
		case "message-error": return typeof value["path"] === "string" && isWireError(value["error"]) ? {
			type: "message-error",
			path: value["path"],
			error: value["error"]
		} : null;
		case "reject": return typeof value["reason"] === "string" ? {
			type: "reject",
			reason: value["reason"]
		} : null;
		case "close": return typeof value["reason"] === "string" ? {
			type: "close",
			reason: value["reason"]
		} : { type: "close" };
		default: return null;
	}
}
/**
* Turns every `Uint8Array` in received data back into an `ArrayBuffer`, replacing it in place in
* arrays and plain objects.
*
* PeerJS binarypack unpacks any binary (`ArrayBuffer` or typed array) as an `ArrayBuffer`, except in
* messages larger than about 16 KB: those are sent in chunks, which PeerJS concatenates into a
* `Uint8Array` before unpacking, so their binary comes out as `Uint8Array`. A `Uint8Array` can only
* come from that path, so converting it gives the same result whatever the size of the message.
*
* This walks every received message instead of patching PeerJS internals, so that the library
* depends only on what PeerJS delivers (docs/issues.md, I-1).
*/
function restoreBinary(value) {
	if (value instanceof Uint8Array) {
		const { buffer, byteOffset, byteLength } = value;
		return buffer instanceof ArrayBuffer && byteOffset === 0 && byteLength === buffer.byteLength ? buffer : value.slice().buffer;
	}
	if (Array.isArray(value)) for (let index = 0; index < value.length; index++) value[index] = restoreBinary(value[index]);
	else if (isPlainObject(value)) for (const key of Object.keys(value)) value[key] = restoreBinary(value[key]);
	return value;
}
function isPlainObject(value) {
	if (!isRecord(value)) return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}
function isId(value) {
	return typeof value === "number" && Number.isSafeInteger(value);
}
// src/connection.ts
/**
* One connection to a remote peer. Obtain it from {@link ServerPeer} or {@link ClientPeer};
* it is not constructed directly.
*
* `Out` is what this side sends and `In` is what it receives.
*/
var Connection = class extends Emitter {
	/** ID of this connection (PeerJS `connectionId`). */
	id;
	/** Peer ID of the remote side. Use it as an address only; it does not identify a device. */
	remoteId;
	/** `metadata` given by the side that initiated the connection. */
	metadata;
	currentState;
	acceptedHandshake = {};
	info;
	lastRtt;
	lastId = 0;
	pending = /* @__PURE__ */ new Map();
	pings = /* @__PURE__ */ new Map();
	openWaiters = [];
	intervalPing = null;
	missedPings = 0;
	pingTimer = null;
	iceTimer = null;
	inbox = null;
	unsubscribe;
	dataConnection;
	init;
	/** @internal Use {@link ServerPeer} or {@link ClientPeer}. */
	constructor(init) {
		super();
		this.init = init;
		this.dataConnection = init.dataConnection;
		this.id = init.dataConnection.connectionId;
		this.remoteId = init.dataConnection.peer;
		this.metadata = unwrapMetadata(init.dataConnection.metadata).metadata;
		this.currentState = init.state;
		const dc = init.dataConnection;
		this.unsubscribe = [
			listen(dc, "data", (data) => this.receive(data)),
			listen(dc, "close", () => this.finish({ code: "lost" })),
			listen(dc, "error", (error) => this.onDataConnectionError(error)),
			listen(dc, "iceStateChanged", (state) => this.onIceStateChanged(state))
		];
		if (this.currentState === "open") this.startPing();
	}
	get state() {
		return this.currentState;
	}
	/**
	* @internal The handshake that the accepting side sent with `accept` (fields are missing if it
	* did not send them).
	*/
	get remoteHandshake() {
		return this.acceptedHandshake;
	}
	/** Why the connection closed; `undefined` while it is not closed. */
	get closeInfo() {
		return this.info;
	}
	/** The last measured round-trip time in milliseconds. */
	get rtt() {
		return this.lastRtt;
	}
	/** Sends a request and resolves with the validated response. */
	request(path, input, options) {
		return this.requestUntyped(path, input, options);
	}
	/** Sends a one-way message. Throws if the connection is not open. */
	send(path, data) {
		this.assertOpen();
		this.write({
			type: "message",
			path,
			data
		});
	}
	/** Measures the round-trip time in milliseconds. */
	ping(options) {
		if (this.currentState !== "open") return Promise.reject(this.notOpenError());
		const id = this.nextId();
		const timeout = options?.timeout ?? this.init.timings.requestTimeout;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pings.delete(id);
				reject(new PeerTsError("timeout", `Ping timed out after ${timeout} ms.`));
			}, timeout);
			this.pings.set(id, {
				sentAt: performance.now(),
				resolve,
				reject,
				timer
			});
			try {
				this.write({
					type: "ping",
					id
				});
			} catch (error) {
				clearTimeout(timer);
				this.pings.delete(id);
				reject(error);
			}
		});
	}
	/** Closes the connection. The remote side receives `reason` and does not reconnect. */
	close(reason) {
		if (this.currentState === "closed") return;
		let flush = false;
		if (this.currentState === "open") try {
			this.write(reason === void 0 ? { type: "close" } : {
				type: "close",
				reason
			});
			flush = true;
		} catch {}
		this.finish(reason === void 0 ? { code: "local" } : {
			code: "local",
			reason
		}, flush);
	}
	/** @internal Resolves when the remote side accepts the connection. */
	waitOpen(timeout) {
		if (this.currentState === "open") return Promise.resolve();
		if (this.currentState === "closed") return Promise.reject(this.notOpenError());
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => this.finish({
				code: "timeout",
				error: new PeerTsError("timeout", `Connecting timed out after ${timeout} ms.`)
			}), timeout);
			this.openWaiters.push({
				resolve: () => {
					clearTimeout(timer);
					resolve();
				},
				reject: (error) => {
					clearTimeout(timer);
					reject(error);
				}
			});
		});
	}
	/** @internal Closes the connection because of `error`. */
	fail(error) {
		this.finish({
			code: "error",
			error
		});
	}
	/** @internal Sends a control message (used for `accept`). */
	sendControl(message) {
		this.write(message);
	}
	handleListenerError(error, event) {
		this.init.logger.error(`peer-ts-promise: a "${event}" listener threw.`, error);
	}
	requestUntyped(path, input, options) {
		if (this.currentState !== "open") return Promise.reject(this.notOpenError());
		const id = this.nextId();
		const timeout = options?.timeout ?? this.init.timings.requestTimeout;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new PeerTsError("timeout", `Request "${path}" timed out after ${timeout} ms.`));
			}, timeout);
			this.pending.set(id, {
				path,
				resolve,
				reject,
				timer
			});
			try {
				this.write({
					type: "request",
					id,
					path,
					data: input
				});
			} catch (error) {
				clearTimeout(timer);
				this.pending.delete(id);
				reject(error);
			}
		});
	}
	receive(raw) {
		const message = parseWireMessage(raw);
		if (message === null) {
			this.init.logger.warn("peer-ts-promise: ignored malformed data.", raw);
			return;
		}
		/* v8 ignore if */
		if (this.currentState === "closed") return;
		switch (message.type) {
			case "ping":
				this.writeQuietly({
					type: "pong",
					id: message.id
				});
				return;
			case "pong":
				this.onPong(message.id);
				return;
			case "close":
				this.finish(message.reason === void 0 ? { code: "remote" } : {
					code: "remote",
					reason: message.reason
				});
				return;
			case "accept":
				this.onAccept(message);
				return;
			case "reject":
				this.finish({
					code: "rejected",
					reason: message.reason
				});
				return;
		}
		if (this.currentState !== "open") {
			this.init.logger.debug("peer-ts-promise: ignored a message before the connection opened.", message);
			return;
		}
		switch (message.type) {
			case "request":
				this.onRequest(message.id, message.path, message.data);
				return;
			case "response":
				this.onResponse(message);
				return;
			case "message":
				this.onMessage(message.path, message.data);
				return;
			case "message-error":
				this.emit("error", { error: fromWireError(message.error) });
				return;
		}
	}
	onAccept(message) {
		if (this.currentState !== "connecting") return;
		const { protocol, version } = message;
		this.acceptedHandshake = {
			...protocol === void 0 ? {} : { protocol },
			...version === void 0 ? {} : { version }
		};
		this.currentState = "open";
		this.startPing();
		for (const waiter of this.openWaiters.splice(0)) waiter.resolve();
		this.emit("open", void 0);
	}
	onRequest(id, path, data) {
		const definition = Object.hasOwn(this.init.receives.requests, path) ? this.init.receives.requests[path] : void 0;
		const handlers = this.init.handlers.requests;
		const handler = handlers !== void 0 && Object.hasOwn(handlers, path) ? handlers[path] : void 0;
		if (definition === void 0 || handler === void 0) {
			this.respondError(id, new PeerTsError("not-found", `No handler for request "${path}".`));
			return;
		}
		this.inOrder(definition.input, data, (result) => {
			if (!result.ok) {
				this.init.logger.warn(`peer-ts-promise: invalid input for request "${path}".`, result.issues);
				this.respondError(id, new PeerTsError("invalid-input", `Invalid input for request "${path}".`, this.init.verboseErrors ? { cause: result.issues } : void 0));
				return;
			}
			let output;
			try {
				output = handler(result.value, this.context());
			} catch (error) {
				this.respondError(id, error);
				return;
			}
			Promise.resolve(output).then((value) => this.respond(id, path, value), (error) => this.respondError(id, error));
		});
	}
	onResponse(message) {
		const request = this.pending.get(message.id);
		if (request === void 0) {
			this.init.logger.debug("peer-ts-promise: ignored a late or unknown response.", message.id);
			return;
		}
		this.pending.delete(message.id);
		clearTimeout(request.timer);
		if (!message.ok) {
			request.reject(fromWireError(message.error));
			return;
		}
		const definition = Object.hasOwn(this.init.sends.requests, request.path) ? this.init.sends.requests[request.path] : void 0;
		if (definition === void 0) {
			request.resolve(message.data);
			return;
		}
		const settle = (result) => {
			if (result.ok) request.resolve(result.value);
			else request.reject(new PeerTsError("invalid-output", `Invalid response for request "${request.path}".`, { cause: result.issues }));
		};
		try {
			const result = validate(definition.output, message.data);
			if (result instanceof Promise) result.then(settle, request.reject);
			else settle(result);
		} catch (error) {
			request.reject(error);
		}
	}
	onMessage(path, data) {
		const validator = Object.hasOwn(this.init.receives.messages, path) ? this.init.receives.messages[path] : void 0;
		if (validator === void 0) {
			this.init.logger.warn(`peer-ts-promise: ignored unknown message "${path}".`);
			this.refuseMessage(path, new PeerTsError("not-found", `Unknown message "${path}".`));
			return;
		}
		const handlers = this.init.handlers.messages;
		const handler = handlers !== void 0 && Object.hasOwn(handlers, path) ? handlers[path] : void 0;
		if (handler === void 0) {
			this.init.logger.debug(`peer-ts-promise: no handler for message "${path}".`);
			return;
		}
		this.inOrder(validator, data, (result) => {
			if (!result.ok) {
				this.init.logger.warn(`peer-ts-promise: ignored invalid message "${path}".`, result.issues);
				this.refuseMessage(path, new PeerTsError("invalid-input", `Invalid data for message "${path}".`, { cause: result.issues }));
				return;
			}
			try {
				const returned = handler(result.value, this.context());
				if (returned instanceof Promise) returned.catch((error) => this.init.logger.error(`peer-ts-promise: handler of message "${path}" failed.`, error));
			} catch (error) {
				this.init.logger.error(`peer-ts-promise: handler of message "${path}" failed.`, error);
			}
		});
	}
	/**
	* Validates and then calls `next`, keeping the arrival order of requests and messages even when
	* a schema validates asynchronously. Handlers themselves run concurrently.
	*/
	inOrder(validator, data, next) {
		const run = () => {
			let result;
			try {
				result = validate(validator, data);
			} catch (error) {
				result = {
					ok: false,
					issues: [{ message: String(error) }]
				};
			}
			if (result instanceof Promise) return result.then(next, (error) => next({
				ok: false,
				issues: [{ message: String(error) }]
			}));
			next(result);
		};
		if (this.inbox === null) {
			const returned = run();
			if (returned !== void 0) this.trackInbox(returned);
		} else this.trackInbox(this.inbox.then(run));
	}
	trackInbox(promise) {
		const tail = promise.catch((error) => this.init.logger.error("peer-ts-promise: dispatch failed.", error)).then(() => {
			if (this.inbox === tail) this.inbox = null;
		});
		this.inbox = tail;
	}
	/**
	* Sends the output of a handler. If it cannot be sent (a value the serializer rejects, such as a
	* `Map`), sends an error instead so that the caller does not wait for its timeout.
	*/
	respond(id, path, data) {
		try {
			this.write({
				type: "response",
				id,
				ok: true,
				data
			});
		} catch (error) {
			this.init.logger.warn(`peer-ts-promise: failed to send the response of "${path}".`, error);
			const reason = error instanceof Error ? error.message : String(error);
			this.respondError(id, /* @__PURE__ */ new Error(`The response of request "${path}" could not be sent: ${reason}`));
		}
	}
	/**
	* Tells the sender that a one-way message was refused, only with `verboseErrors`. Otherwise the
	* message is dropped silently, so that a malicious peer learns nothing.
	*/
	refuseMessage(path, error) {
		if (this.init.verboseErrors) this.writeQuietly({
			type: "message-error",
			path,
			error: toWireError(error)
		});
	}
	respondError(id, error) {
		if (!(error instanceof PeerTsError)) this.init.logger.debug("peer-ts-promise: a request handler threw.", error);
		this.writeQuietly({
			type: "response",
			id,
			ok: false,
			error: toWireError(error)
		});
	}
	context() {
		return { connection: this };
	}
	startPing() {
		const { pingInterval, pingMaxMissed } = this.init.timings;
		if (pingInterval === null || this.pingTimer !== null) return;
		this.pingTimer = setInterval(() => {
			if (this.intervalPing !== null) {
				this.missedPings++;
				if (this.missedPings >= pingMaxMissed) {
					this.finish({ code: "ping-timeout" });
					return;
				}
			}
			const id = this.nextId();
			this.intervalPing = {
				id,
				sentAt: performance.now()
			};
			this.writeQuietly({
				type: "ping",
				id
			});
		}, pingInterval);
	}
	onPong(id) {
		const now = performance.now();
		this.missedPings = 0;
		if (this.intervalPing?.id === id) {
			const rtt = now - this.intervalPing.sentAt;
			this.intervalPing = null;
			this.lastRtt = rtt;
			this.emit("ping", { rtt });
			return;
		}
		const ping = this.pings.get(id);
		if (ping !== void 0) {
			this.pings.delete(id);
			clearTimeout(ping.timer);
			this.lastRtt = now - ping.sentAt;
			ping.resolve(this.lastRtt);
		}
	}
	onDataConnectionError(error) {
		const converted = fromPeerJsError(error);
		const type = error?.type;
		if (type === "negotiation-failed" || type === "connection-closed") {
			this.finish({
				code: "lost",
				error: new PeerTsError("webrtc", converted.message, { cause: error })
			});
			return;
		}
		this.init.logger.warn("peer-ts-promise: DataConnection error.", error);
	}
	onIceStateChanged(state) {
		if (state === "disconnected") {
			if (this.iceTimer === null) this.iceTimer = setTimeout(() => {
				this.iceTimer = null;
				this.finish({ code: "lost" });
			}, this.init.timings.iceDisconnectedTimeout);
			return;
		}
		if (this.iceTimer !== null) {
			clearTimeout(this.iceTimer);
			this.iceTimer = null;
		}
		if (state === "failed" || state === "closed") this.finish({ code: "lost" });
	}
	finish(info, flush = false) {
		/* v8 ignore if */
		if (this.currentState === "closed") return;
		this.currentState = "closed";
		this.info = info;
		if (this.pingTimer !== null) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
		if (this.iceTimer !== null) {
			clearTimeout(this.iceTimer);
			this.iceTimer = null;
		}
		const error = this.notOpenError();
		for (const request of this.pending.values()) {
			clearTimeout(request.timer);
			request.reject(error);
		}
		this.pending.clear();
		for (const ping of this.pings.values()) {
			clearTimeout(ping.timer);
			ping.reject(error);
		}
		this.pings.clear();
		for (const waiter of this.openWaiters.splice(0)) waiter.reject(error);
		for (const unsubscribe of this.unsubscribe) unsubscribe();
		closeDataConnection(this.dataConnection, flush);
		this.emit("close", info);
	}
	notOpenError() {
		const info = this.info;
		if (info === void 0) return new PeerTsError("not-connected", "The connection is not open yet.");
		if (info.error !== void 0) return info.error;
		if (info.code === "rejected")
 /* v8 ignore next */
		return new RejectedError(info.reason ?? "");
		return new PeerTsError("closed", `The connection is closed (${info.code}${info.reason === void 0 ? "" : `: ${info.reason}`}).`);
	}
	assertOpen() {
		if (this.currentState !== "open") throw this.notOpenError();
	}
	nextId() {
		this.lastId = this.lastId >= Number.MAX_SAFE_INTEGER ? 1 : this.lastId + 1;
		return this.lastId;
	}
	write(message) {
		const result = this.dataConnection.send(message);
		if (result instanceof Promise) result.catch((error) => this.init.logger.warn("peer-ts-promise: send failed.", error));
	}
	writeQuietly(message) {
		try {
			this.write(message);
		} catch (error) {
			this.init.logger.warn("peer-ts-promise: send failed.", error);
		}
	}
};
/**
* Closes a DataConnection. With `flush`, waits (up to {@link closeGracePeriod}) for the data
* already sent to be delivered before the channel closes.
*/
function closeDataConnection(dataConnection, flush) {
	try {
		if (flush && dataConnection.open) {
			dataConnection.close({ flush: true });
			setTimeout(() => dataConnection.close(), closeGracePeriod);
		} else dataConnection.close();
	} catch {}
}
// src/logger.ts
const noop = () => {};
/** Fills the missing methods of a partial logger with no-ops. */
function toLogger(logger) {
	return {
		debug: logger?.debug?.bind(logger) ?? noop,
		info: logger?.info?.bind(logger) ?? noop,
		warn: logger?.warn?.bind(logger) ?? noop,
		error: logger?.error?.bind(logger) ?? noop
	};
}
// src/session.ts
/** Errors after which the peer cannot be used any more. */
const fatalErrors = /* @__PURE__ */ new Set([
	"browser-incompatible",
	"invalid-id",
	"invalid-key",
	"ssl-unavailable"
]);
/** Errors about one connection attempt, not about the signaling server. */
const connectionErrors = /* @__PURE__ */ new Set(["peer-unavailable", "webrtc"]);
/**
* Owns the PeerJS `Peer`: opens it, reconnects to the signaling server, and recreates the `Peer`
* with the same ID when PeerJS has destroyed it. Callers keep their subscriptions on the wrapper,
* so recreating the `Peer` is invisible to them.
*
* @internal
*/
var PeerSession = class {
	config;
	callbacks;
	currentId;
	currentStatus = "idle";
	current = null;
	everOpened = false;
	attempt = 0;
	retryTimer = null;
	openTimer = null;
	waiters = [];
	detach = [];
	constructor(config, callbacks) {
		this.config = config;
		this.callbacks = callbacks;
		this.currentId = config.id;
	}
	/** The peer ID. Kept while reconnecting. */
	get id() {
		return this.currentId;
	}
	get status() {
		return this.currentStatus;
	}
	/** The PeerJS `Peer` while it is open. */
	get peer() {
		return this.currentStatus === "open" ? this.current : null;
	}
	/** Opens the connection to the signaling server (or waits for the reconnection) and returns the ID. */
	open() {
		switch (this.currentStatus) {
			case "open": return Promise.resolve(this.currentId);
			case "closed": return Promise.reject(new PeerTsError("destroyed", "The peer is destroyed."));
			case "reconnecting": return this.waitReconnection();
		}
		const opened = new Promise((resolve, reject) => {
			this.waiters.push({
				resolve,
				reject
			});
		});
		if (this.currentStatus === "idle") {
			this.setStatus("opening");
			this.startOpenTimer();
			this.createPeer();
		}
		return opened;
	}
	/** Waits for the ongoing reconnection, up to `openTimeout`. The reconnection itself goes on. */
	waitReconnection() {
		return new Promise((resolve, reject) => {
			const timeout = this.config.openTimeout;
			const timer = setTimeout(() => {
				this.waiters = this.waiters.filter((item) => item !== waiter);
				reject(new PeerTsError("timeout", `Reconnecting to the signaling server timed out after ${timeout} ms.`));
			}, timeout);
			const waiter = {
				resolve: (id) => {
					clearTimeout(timer);
					resolve(id);
				},
				reject: (error) => {
					clearTimeout(timer);
					reject(error);
				}
			};
			this.waiters.push(waiter);
		});
	}
	destroy() {
		this.close(new PeerTsError("destroyed", "The peer is destroyed."));
	}
	async createPeer() {
		let peer;
		try {
			const created = this.config.createPeer(this.currentId, this.config.peerOptions);
			peer = created instanceof Promise ? await created : created;
		} catch (error) {
			this.onAttemptFailed(fromPeerJsError(error));
			return;
		}
		if (this.currentStatus === "closed" || this.currentStatus === "idle") {
			peer.destroy();
			return;
		}
		this.current = peer;
		let opened = false;
		this.detach = [
			listen(peer, "open", (id) => {
				opened = true;
				this.onPeerOpen(id);
			}),
			listen(peer, "connection", (dataConnection) => {
				this.callbacks.onConnection(dataConnection);
			}),
			listen(peer, "call", (mediaConnection) => {
				mediaConnection.close();
			}),
			listen(peer, "disconnected", () => {
				if (this.current !== peer || peer.destroyed) return;
				if (opened) this.scheduleRetry();
				else peer.destroy();
			}),
			listen(peer, "close", () => {
				/* v8 ignore if */
				if (this.current !== peer) return;
				this.detachPeer();
				this.onAttemptFailed(new PeerTsError("disconnected", "The connection to the signaling server was closed."));
			}),
			listen(peer, "error", (error) => {
				/* v8 ignore else */
				if (this.current === peer) this.onPeerError(fromPeerJsError(error));
			})
		];
		if (peer.open && typeof peer.id === "string") {
			opened = true;
			this.onPeerOpen(peer.id);
		}
	}
	onPeerOpen(id) {
		this.currentId = id;
		this.everOpened = true;
		this.attempt = 0;
		this.clearOpenTimer();
		this.setStatus("open");
		for (const waiter of this.waiters.splice(0)) waiter.resolve(id);
		this.callbacks.onOpen(id);
	}
	onPeerError(error) {
		if (connectionErrors.has(error.code)) {
			this.callbacks.onError(error, false);
			return;
		}
		if (fatalErrors.has(error.code)) {
			this.close(error);
			return;
		}
		this.config.logger.warn("peer-ts-promise: signaling error.", error);
		if (!this.everOpened) {
			this.failFirstAttempt(error);
			return;
		}
		this.callbacks.onError(error, false);
	}
	/** The current `Peer` is gone (destroyed or failed to be created). */
	onAttemptFailed(error) {
		if (this.currentStatus === "closed") return;
		if (this.everOpened) this.scheduleRetry();
		else this.failFirstAttempt(error);
	}
	failFirstAttempt(error) {
		if (this.currentStatus !== "opening") return;
		this.clearOpenTimer();
		this.disposePeer();
		this.setStatus("idle");
		this.callbacks.onError(error, false);
		for (const waiter of this.waiters.splice(0)) waiter.reject(error);
	}
	scheduleRetry() {
		if (this.retryTimer !== null || this.currentStatus === "closed") return;
		const policy = this.config.retry;
		const delay = policy === null ? null : retryDelay(policy, this.attempt);
		if (delay === null) {
			this.close(new PeerTsError(policy === null ? "disconnected" : "retry-exhausted", "Lost the connection to the signaling server."));
			return;
		}
		this.attempt++;
		this.setStatus("reconnecting");
		this.config.logger.info(`peer-ts-promise: reconnecting to the signaling server in ${delay} ms.`);
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			const peer = this.current;
			if (peer !== null && !peer.destroyed && peer.disconnected) try {
				peer.reconnect();
				return;
			} catch (error) {
				this.config.logger.warn("peer-ts-promise: reconnect() failed.", error);
			}
			this.disposePeer();
			this.createPeer();
		}, delay);
	}
	close(error) {
		if (this.currentStatus === "closed") return;
		const fatal = error.code !== "destroyed";
		this.clearOpenTimer();
		if (this.retryTimer !== null) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.disposePeer();
		this.setStatus("closed");
		for (const waiter of this.waiters.splice(0)) waiter.reject(error);
		if (fatal) this.callbacks.onError(error, true);
	}
	startOpenTimer() {
		this.clearOpenTimer();
		this.openTimer = setTimeout(() => {
			this.openTimer = null;
			this.failFirstAttempt(new PeerTsError("timeout", `Opening the peer timed out after ${this.config.openTimeout} ms.`));
		}, this.config.openTimeout);
	}
	clearOpenTimer() {
		if (this.openTimer !== null) {
			clearTimeout(this.openTimer);
			this.openTimer = null;
		}
	}
	detachPeer() {
		for (const off of this.detach.splice(0)) off();
		this.current = null;
	}
	disposePeer() {
		const peer = this.current;
		this.detachPeer();
		if (peer !== null && !peer.destroyed) try {
			peer.destroy();
		} catch (error) {
			this.config.logger.warn("peer-ts-promise: destroy() failed.", error);
		}
	}
	setStatus(status) {
		if (this.currentStatus !== status) {
			this.currentStatus = status;
			this.callbacks.onStatus(status);
		}
	}
};
// src/base.ts
/** @internal The common part of {@link ServerPeer} and {@link ClientPeer}. */
var PeerBase = class extends Emitter {
	session;
	logger;
	timings;
	retry;
	destroyed = false;
	/** What this side tells the remote side when connecting. */
	handshake;
	onVersionMismatch;
	connectionInit;
	constructor(options) {
		super();
		this.logger = toLogger(options.logger);
		this.timings = resolveTimings(options);
		this.retry = resolveRetryPolicy(options.reconnect);
		this.handshake = {
			protocol: 1,
			version: options.version
		};
		this.onVersionMismatch = options.onVersionMismatch;
		this.connectionInit = {
			sends: options.sends,
			receives: options.receives,
			handlers: options.handlers,
			timings: this.timings,
			logger: this.logger,
			verboseErrors: options.verboseErrors ?? false
		};
		this.session = new PeerSession({
			id: options.id,
			peerOptions: options.peerOptions ?? {},
			createPeer: options.createPeer ?? createPeerJsPeer,
			retry: this.retry,
			openTimeout: options.openTimeout ?? 1e4,
			logger: this.logger
		}, {
			onOpen: (id) => this.emitPeerEvent("open", { id }),
			onStatus: (status) => this.emitPeerEvent("signaling", { status }),
			onConnection: (dataConnection) => this.handleDataConnection(dataConnection),
			onError: (error, fatal) => this.handleSessionError(error, fatal)
		});
	}
	/** The peer ID; `undefined` until it is opened when the signaling server assigns it. */
	get id() {
		return this.session.id;
	}
	/** State of the connection to the signaling server. */
	get signalingStatus() {
		return this.session.status;
	}
	/** Registers with the signaling server and resolves with the peer ID. */
	open() {
		return this.session.open();
	}
	createConnection(dataConnection, state) {
		const connection = new Connection({
			...this.connectionInit,
			dataConnection,
			state
		});
		connection.on("ping", ({ rtt }) => this.emitPeerEvent("ping", {
			connection,
			rtt
		}));
		connection.on("error", ({ error }) => this.emitPeerEvent("error", {
			error,
			fatal: false,
			connection
		}));
		return connection;
	}
	/**
	* Checks the remote handshake. Returns `null` to go on, or the error code that refuses the
	* connection: `protocol-mismatch` (always refused) or `version-mismatch` (unless
	* `onVersionMismatch` allows it).
	*/
	async checkHandshake(remote, remoteId) {
		if (remote?.protocol !== this.handshake.protocol || remote.version === void 0) {
			this.logger.warn(`peer-ts-promise: ${remoteId} uses another wire format (protocol ${String(remote?.protocol)}, this side ${this.handshake.protocol}).`);
			return "protocol-mismatch";
		}
		if (remote.version === this.handshake.version) return null;
		const mismatch = {
			local: this.handshake.version,
			remote: remote.version,
			remoteId
		};
		let allowed = false;
		try {
			allowed = await this.onVersionMismatch?.(mismatch) ?? false;
		} catch (error) {
			this.logger.error("peer-ts-promise: onVersionMismatch threw; refusing.", error);
		}
		if (!allowed) this.logger.warn(`peer-ts-promise: version mismatch with ${remoteId} (this side "${mismatch.local}", remote "${mismatch.remote}").`);
		return allowed ? null : "version-mismatch";
	}
	handleSessionError(error, fatal) {
		this.emitPeerEvent("error", {
			error,
			fatal
		});
	}
	emitPeerEvent(event, payload) {
		this.emit(event, payload);
	}
	handleListenerError(error, event) {
		this.logger.error(`peer-ts-promise: a "${String(event)}" listener threw.`, error);
	}
};
// src/client.ts
/** Closes after which the client reconnects. The others are deliberate. */
const reconnectCodes = /* @__PURE__ */ new Set([
	"lost",
	"ping-timeout",
	"timeout",
	"error"
]);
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
var ClientPeer = class extends PeerBase {
	currentState = "idle";
	current = null;
	pending = null;
	target = null;
	/** Incremented by every `connect`, `disconnect` and `destroy` to cancel older attempts. */
	generation = 0;
	retryTimer = null;
	options;
	constructor(options) {
		super(options);
		this.options = options;
	}
	get state() {
		return this.currentState;
	}
	/** The open connection, if any. */
	get connection() {
		return this.current;
	}
	/**
	* Connects to `remoteId` and resolves when the remote side accepts. An existing connection is
	* closed first. Rejects with {@link RejectedError} when the remote side refuses.
	*/
	async connect(remoteId, options) {
		if (this.destroyed) throw new PeerTsError("destroyed", "The peer is destroyed.");
		this.cancel();
		const generation = this.generation;
		this.target = {
			remoteId,
			metadata: options?.metadata
		};
		this.setState("connecting");
		try {
			return await this.attempt(generation);
		} catch (error) {
			if (generation === this.generation) {
				this.target = null;
				this.setState("idle");
			}
			throw error;
		}
	}
	/** Closes the connection (sending `reason`) and stops reconnecting. */
	disconnect(reason) {
		if (this.destroyed) return;
		this.cancel(reason);
		this.setState("idle");
	}
	/** Sends a request through the current connection. */
	request(path, input, options) {
		const connection = this.current;
		if (connection === null) return Promise.reject(new PeerTsError("not-connected", "Not connected."));
		return connection.request(path, input, options);
	}
	/** Sends a one-way message through the current connection. Throws if not connected. */
	send(path, data) {
		const connection = this.current;
		if (connection === null) throw new PeerTsError("not-connected", "Not connected.");
		connection.send(path, data);
	}
	/** Closes the connection (sending `reason`) and the peer. The instance cannot be reused. */
	destroy(reason) {
		if (this.destroyed) return;
		this.cancel(reason);
		this.destroyed = true;
		this.session.destroy();
		this.setState("destroyed");
	}
	handleDataConnection(dataConnection) {
		this.logger.debug("peer-ts-promise: refused an incoming connection to a client.", dataConnection.peer);
		dataConnection.close();
	}
	handleSessionError(error, fatal) {
		if (error.code === "peer-unavailable" && this.pending !== null) this.pending.fail(error);
		super.handleSessionError(error, fatal);
	}
	/** One connection attempt to the current target. */
	async attempt(generation) {
		const target = this.target;
		/* v8 ignore if */
		if (target === null) throw new PeerTsError("closed", "The connection attempt was cancelled.");
		await this.session.open();
		this.assertCurrent(generation);
		const dataConnection = this.session.peer?.connect(target.remoteId, {
			reliable: true,
			...this.options.connectOptions,
			metadata: wrapMetadata(this.handshake, target.metadata)
		});
		if (dataConnection === void 0) throw new PeerTsError("disconnected", "Not connected to the signaling server.");
		const connection = this.createConnection(dataConnection, "connecting");
		this.pending = connection;
		try {
			await connection.waitOpen(this.options.connectTimeout ?? 1e4);
		} finally {
			if (this.pending === connection) this.pending = null;
		}
		const refused = await this.checkHandshake(connection.remoteHandshake, target.remoteId);
		if (refused !== null) {
			connection.close(refused);
			throw new PeerTsError(refused, refused === "version-mismatch" ? `The server has version "${String(connection.remoteHandshake.version)}", this side "${this.handshake.version}".` : "The server uses another wire format.");
		}
		if (generation !== this.generation) {
			connection.close();
			throw new PeerTsError("closed", "The connection attempt was cancelled.");
		}
		this.current = connection;
		connection.on("close", (info) => this.onClose(connection, info, generation));
		this.setState("connected");
		this.emit("connect", { connection });
		return connection;
	}
	onClose(connection, info, generation) {
		if (this.current !== connection) return;
		this.current = null;
		const policy = reconnectCodes.has(info.code) ? this.retry : null;
		this.emit("disconnect", {
			connection,
			info,
			reconnecting: policy !== null
		});
		if (policy === null) {
			this.target = null;
			this.setState("idle");
		} else this.scheduleReconnect(generation, 0, policy);
	}
	scheduleReconnect(generation, attempt, policy) {
		const delay = retryDelay(policy, attempt);
		if (delay === null) {
			this.target = null;
			this.setState("idle");
			this.emitPeerEvent("error", {
				error: new PeerTsError("retry-exhausted", "Gave up reconnecting."),
				fatal: false
			});
			return;
		}
		this.setState("reconnecting");
		this.emit("reconnecting", {
			attempt: attempt + 1,
			delay
		});
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			/* v8 ignore if */
			if (generation !== this.generation) return;
			this.attempt(generation).catch((error) => {
				if (generation !== this.generation) return;
				if (error instanceof RejectedError || error instanceof PeerTsError && (error.code === "version-mismatch" || error.code === "protocol-mismatch")) {
					this.target = null;
					this.setState("idle");
					this.emitPeerEvent("error", {
						error,
						fatal: false
					});
					return;
				}
				this.logger.info("peer-ts-promise: reconnection attempt failed.", error);
				this.scheduleReconnect(generation, attempt + 1, policy);
			});
		}, delay);
	}
	/** Cancels the attempt in progress, the scheduled reconnection and the current connection. */
	cancel(reason) {
		this.generation++;
		this.target = null;
		if (this.retryTimer !== null) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		const pending = this.pending;
		this.pending = null;
		pending?.close(reason);
		const current = this.current;
		this.current = null;
		if (current !== null) {
			current.close(reason);
			this.emit("disconnect", {
				connection: current,
				/* v8 ignore next */
				info: current.closeInfo ?? { code: "local" },
				reconnecting: false
			});
		}
	}
	assertCurrent(generation) {
		if (generation !== this.generation || this.destroyed) throw new PeerTsError("closed", "The connection attempt was cancelled.");
	}
	setState(state) {
		if (this.currentState !== state) {
			this.currentState = state;
			this.emit("state", { state });
		}
	}
};
// src/server.ts
/** Reasons that the library itself uses to refuse a connection. */
const RejectReasons = {
	maxConnections: "max-connections",
	acceptError: "accept-error",
	rejected: "rejected",
	versionMismatch: "version-mismatch",
	protocolMismatch: "protocol-mismatch"
};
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
var ServerPeer = class extends PeerBase {
	connectionMap = /* @__PURE__ */ new Map();
	reserved = 0;
	options;
	constructor(options) {
		super(options);
		this.options = options;
	}
	/** The open connections. */
	get connections() {
		return [...this.connectionMap.values()];
	}
	/** Sends a request through `connection`. Same as `connection.request(...)`. */
	request(connection, path, input, options) {
		return connection.request(path, input, options);
	}
	/** Sends a request to every connection and collects the results. */
	async requestAll(path, input, options) {
		const targets = this.targets(options);
		const results = await Promise.allSettled(targets.map((connection) => connection.request(path, input, options)));
		return new Map(targets.map((connection, index) => [connection, results[index]]));
	}
	/** Sends a one-way message to every connection. Failures are logged, not thrown. */
	broadcast(path, data, options) {
		for (const connection of this.targets(options)) try {
			connection.send(path, data);
		} catch (error) {
			this.logger.warn(`peer-ts-promise: broadcast to ${connection.remoteId} failed.`, error);
		}
	}
	/** Closes every connection (sending `reason`) and the peer. The instance cannot be reused. */
	destroy(reason) {
		if (this.destroyed) return;
		this.destroyed = true;
		for (const connection of this.connectionMap.values()) connection.close(reason);
		this.session.destroy();
	}
	handleDataConnection(dataConnection) {
		this.admit(dataConnection);
	}
	async admit(dataConnection) {
		const { handshake, metadata } = unwrapMetadata(dataConnection.metadata);
		const request = {
			remoteId: dataConnection.peer,
			connectionId: dataConnection.connectionId,
			metadata
		};
		/* v8 ignore if */
		if (this.destroyed) {
			closeDataConnection(dataConnection, false);
			return;
		}
		const max = this.options.maxConnections ?? Number.POSITIVE_INFINITY;
		if (this.connectionMap.size + this.reserved >= max) {
			await this.refuse(dataConnection, request, RejectReasons.maxConnections);
			return;
		}
		this.reserved++;
		let reason;
		try {
			reason = await this.checkHandshake(handshake, request.remoteId) ?? await this.decide(request);
			if (reason === null) await this.waitOpen(dataConnection);
		} catch (error) {
			this.logger.debug("peer-ts-promise: an incoming connection failed to open.", error);
			closeDataConnection(dataConnection, false);
			return;
		} finally {
			this.reserved--;
		}
		/* v8 ignore if */
		if (this.destroyed) {
			closeDataConnection(dataConnection, false);
			return;
		}
		if (reason !== null) {
			await this.refuse(dataConnection, request, reason);
			return;
		}
		const connection = this.createConnection(dataConnection, "open");
		this.connectionMap.set(connection.id, connection);
		connection.on("close", (info) => {
			this.connectionMap.delete(connection.id);
			this.emit("disconnect", {
				connection,
				info
			});
		});
		try {
			connection.sendControl({
				type: "accept",
				...this.handshake
			});
		} catch (error) {
			connection.fail(new PeerTsError("closed", "Failed to accept the connection.", { cause: error }));
			return;
		}
		this.emit("connection", { connection });
	}
	/** Runs the accept hook. Returns `null` to accept, or the reason to refuse. */
	async decide(request) {
		const accept = this.options.accept;
		if (accept === void 0) return null;
		let decision;
		try {
			decision = await accept(request);
		} catch (error) {
			this.logger.error("peer-ts-promise: the accept hook threw.", error);
			return RejectReasons.acceptError;
		}
		if (decision === true) return null;
		return decision === false ? RejectReasons.rejected : decision.reject;
	}
	/** Waits for the DataConnection to open, then sends the reason and closes it. */
	async refuse(dataConnection, request, reason) {
		this.emit("reject", {
			request,
			reason
		});
		try {
			await this.waitOpen(dataConnection);
			await dataConnection.send({
				type: "reject",
				reason
			});
			closeDataConnection(dataConnection, true);
		} catch (error) {
			this.logger.debug("peer-ts-promise: failed to send the reject reason.", error);
			closeDataConnection(dataConnection, false);
		}
	}
	waitOpen(dataConnection) {
		if (dataConnection.open) return Promise.resolve();
		const timeout = this.options.connectTimeout ?? 1e4;
		return new Promise((resolve, reject) => {
			const finish = (error) => {
				clearTimeout(timer);
				for (const off of offs) off();
				if (error === void 0) resolve();
				else reject(error);
			};
			const timer = setTimeout(() => finish(new PeerTsError("timeout", `The connection did not open in ${timeout} ms.`)), timeout);
			const offs = [
				listen(dataConnection, "open", () => finish()),
				listen(dataConnection, "close", () => finish(new PeerTsError("closed", "The connection closed before it opened."))),
				listen(dataConnection, "error", (error) => finish(new PeerTsError("webrtc", "The connection failed before it opened.", { cause: error })))
			];
		});
	}
	targets(options) {
		const except = options?.except;
		const list = except === void 0 ? [] : isRefList(except) ? except : [except];
		const skip = new Set(list.map((connection) => connection.id));
		return [...this.connectionMap.values()].filter((connection) => connection.state === "open" && !skip.has(connection.id));
	}
};
function isRefList(value) {
	return Array.isArray(value);
}
export { ClientPeer, Emitter, PeerTsError, RejectReasons, RejectedError, RemoteError, ServerPeer, createPeerJsPeer, defaultRetryPolicy, defineContract, unchecked, validate };

//# sourceMappingURL=index.js.map