# peer-ts-promise

Promise-based, type-safe messaging on top of [PeerJS](https://peerjs.com/).

> **Status: work in progress.** The API may still change and nothing is published to npm.
> The design document (in Japanese) is [docs/design.md](./docs/design.md), and the record of decisions and
> bugs is [docs/issues.md](./docs/issues.md).

## Features

- **Typed request/response** — declare each path once, `await` the validated reply.
- **One-way send and broadcast** — fire-and-forget messages to one peer or to every peer.
- **Validation** — type guards or any [Standard Schema](https://standardschema.dev/) (valibot, zod,
  ArkType…), on the receiving side for inputs and on the requesting side for outputs.
- **Binary friendly** — `ArrayBuffer`s and typed arrays travel as binary (PeerJS
  `serialization: "binary"`) and always arrive as `ArrayBuffer`, whatever the size of the message.
- **Connection management** — an accept hook that refuses with a reason, a connection limit, ping
  with round-trip time, and reconnection with backoff (to the signaling server and to the host).
- **No silent failures** — fatal errors are emitted as typed events; IDs and subscriptions survive
  the recreation of the PeerJS `Peer`.
- **Environment agnostic** — no Node.js types, no `console` output unless you pass a logger,
  and PeerJS is imported lazily (safe to import during SSR).

What this library deliberately does **not** do: application concepts such as rooms, players, state
versions or hashes. Define your own messages on top of it.

## Requirements

- `peerjs` `^1.5.0` (peer dependency)
- A browser (or WebView) with WebRTC DataChannel support

## Usage

The topology is a star: one `ServerPeer` (the host) accepts connections from `ClientPeer`s.

### 1. Define the contracts (shared by both sides)

A contract describes what one side **sends** and the other side **receives**. Types are inferred
from the validators; `unchecked<T>()` declares a type without checking it.

```ts
import { defineContract, unchecked } from 'peer-ts-promise'
import * as v from 'valibot'

export const toHost = defineContract({
  requests: {
    join: {
      input: v.object({ name: v.string() }),
      output: v.object({ seat: v.number() }),
    },
  },
  messages: {
    ack: unchecked<{ seq: number }>(),
  },
})

export const toGuest = defineContract({
  messages: {
    state: unchecked<{ seq: number; board: ArrayBuffer }>(),
  },
})
```

### 2. Host

```ts
import { ServerPeer } from 'peer-ts-promise'

const host = new ServerPeer({
  version: '1.4.0', // required on both sides; another version is refused (`onVersionMismatch`)
  sends: toGuest,
  receives: toHost,
  id: 'my-room-1234', // fixed, so invitations stay valid after a reload
  maxConnections: 10,
  accept: ({ metadata }) =>
    (metadata as { token?: string }).token === token ? true : { reject: 'invalid-token' },
  handlers: {
    requests: {
      // `connection` tells which connection the request came from.
      join: ({ name }, { connection }) => ({ seat: seats.assign(connection.id, name) }),
    },
    messages: {
      ack: ({ seq }, { connection }) => acks.set(connection.id, seq),
    },
  },
})

host.on('connection', ({ connection }) => console.log('joined', connection.remoteId))
host.on('disconnect', ({ connection, info }) => console.log('left', info.code, info.reason))
host.on('error', ({ error, fatal }) => fatal && showFatal(error.code))

await host.open()
host.broadcast('state', { seq: 1, board })
```

### 3. Guest

```ts
import { ClientPeer, RejectedError } from 'peer-ts-promise'

const guest = new ClientPeer({
  version: '1.4.0',
  sends: toHost,
  receives: toGuest,
  handlers: {
    messages: {
      state: ({ seq, board }) => {
        render(board)
        guest.send('ack', { seq })
      },
    },
  },
})

guest.on('state', ({ state }) => showStatus(state)) // connecting / connected / reconnecting…

try {
  await guest.connect('my-room-1234', { metadata: { token } })
  const { seat } = await guest.request('join', { name: 'Alice' })
} catch (error) {
  if (error instanceof RejectedError) showRefused(error.reason) // 'invalid-token', 'version-mismatch'…
}
```

## Behavior

| Topic              | Default and options                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request timeout    | 5 s (`requestTimeout`, or `{ timeout }` per call). Rejects with `PeerTsError` code `timeout`.                                                                                                                                                                                                                                                                                                                                                                                                |
| Errors of requests | A throwing handler rejects the caller with `RemoteError` (`remoteName`, `message`, and `cause` if JSON-serializable; no stack). So does a handler whose output cannot be serialized (a `Map`…), without waiting for the timeout. Other codes: `not-found`, `invalid-input` (without the validation issues unless the receiver has `verboseErrors`), `invalid-output`, `closed`, `not-connected`.                                                                                             |
| Refused messages   | A one-way message that fails validation or has an unknown path is dropped and logged, and the sender learns nothing, so a malicious peer gets no answer. For development, `verboseErrors: true` on the receiver makes the sender emit a non-fatal `error` event (`invalid-input` or `not-found`, with `connection`).                                                                                                                                                                         |
| Versions           | `version` is required on both sides and exchanged when connecting, with the wire format version of this library. The server checks before `accept` and refuses another version with `version-mismatch`; if it allows it, the client checks too and fails `connect()` with the code `version-mismatch`. `onVersionMismatch: ({ local, remote }) => boolean` returns `true` to go on. Another wire format is always refused (`protocol-mismatch`). The client does not reconnect after either. |
| Ping               | Every 10 s from both sides; the connection closes (`ping-timeout`) after 3 unanswered pings (`ping: { interval, maxMissed }` or `false`). The round-trip time is in `connection.rtt` and the `ping` event.                                                                                                                                                                                                                                                                                   |
| Lost connections   | Closing of the DataChannel, ICE `failed`/`closed`, or ICE `disconnected` for 5 s (`iceDisconnectedTimeout`) close the connection at once (`lost`).                                                                                                                                                                                                                                                                                                                                           |
| Reconnection       | 1 s, 2 s, 4 s, 8 s, then every 10 s without limit (`reconnect: { delays, maxAttempts }` or `false`). The client reconnects after `lost`, `ping-timeout`, `timeout` and `error`, but not after a deliberate close by either side or a rejection.                                                                                                                                                                                                                                              |
| Signaling server   | Reconnects with the same policy and the same ID. If PeerJS destroyed the `Peer`, a new one is created with the same ID; your subscriptions stay.                                                                                                                                                                                                                                                                                                                                             |
| Accepting          | `accept` returns `true`, `false` or `{ reject: reason }` (may be async). The reason reaches the client before the connection closes. Built-in reasons are in `RejectReasons`. `metadata` is what the client passed to `connect`; the library sends its handshake beside it.                                                                                                                                                                                                                  |
| Channel            | Clients connect with `reliable: true` (ordered and reliable). PeerJS itself defaults to an unordered channel. Change it with `connectOptions`.                                                                                                                                                                                                                                                                                                                                               |
| Order              | Requests and messages are handed to handlers in arrival order, even when a schema validates asynchronously. Handlers run concurrently.                                                                                                                                                                                                                                                                                                                                                       |
| Serialization      | PeerJS `binary` (binarypack): plain objects, arrays, strings, numbers, booleans, `null` and binary. Binary (`ArrayBuffer` or a typed array) always arrives as `ArrayBuffer`; a `DataView` cannot be sent. Some values change or cannot be sent; see below. Large messages are split into ~16 KB chunks by PeerJS.                                                                                                                                                                            |
| Logging            | Silent by default. Pass `logger: console` (or any `{ debug, info, warn, error }`).                                                                                                                                                                                                                                                                                                                                                                                                           |
| PeerJS options     | `id` and `peerOptions` (signaling server, `config.iceServers` for STUN/TURN…) are passed to the PeerJS `Peer`. `createPeer` replaces the factory (used by the tests to inject a fake).                                                                                                                                                                                                                                                                                                       |

### Values that change on the way

PeerJS binarypack does not carry every value faithfully, and this library does not check or convert
what you send (that would cost a walk over every message). Keep messages to plain objects, arrays,
strings, booleans, `null`, binary and numbers within the safe range below, and check ranges in your
validators where it matters.

| Sent                                                      | Received                                        |
| --------------------------------------------------------- | ----------------------------------------------- |
| `undefined`                                               | `null`                                          |
| `NaN`                                                     | another number (`1.1125369292536007e-308`)      |
| `-0`                                                      | `0`                                             |
| some integers below -2³¹                                  | another integer (`-3000000000` → `-3000000512`) |
| `2⁶³`, `2⁶⁴`                                              | a negative number, `0`                          |
| `Infinity`, `-Infinity`, integers above 2⁶⁴ or below -2⁶³ | throws when sending                             |
| `Date`                                                    | the string of `toString()`                      |
| an instance of a class                                    | a plain object                                  |
| `Map`, `Set`, `bigint`, `symbol`, functions, `DataView`   | throws when sending                             |

Fractions, integers from -2³¹ to 2⁵³, and timestamps such as `Date.now()` arrive unchanged.

A `Blob` can be sent but is **not guaranteed to work**: it arrives as an `ArrayBuffer`, but PeerJS
reads it asynchronously before sending, so the message may arrive after messages sent later, and a
failure to send it is only logged. This is untested. Prefer an `ArrayBuffer`
(`await blob.arrayBuffer()`).

Contract types are not checked against this table: they come from your validators, and
`unchecked<T>()` takes `T` on trust. Declare the type that **arrives**, not the type you would like
to send. For example, `unchecked<{ at: Date }>()` compiles, but `at` arrives as a string; write
`unchecked<{ at: number }>()` and send `Date.now()`. Likewise, declare binary as `ArrayBuffer`, not
`Uint8Array`.

## Development

```sh
npm install
npm run check      # type-check, lint, test (with coverage) and build
```

| Script                  | What it does                                                             |
| ----------------------- | ------------------------------------------------------------------------ |
| `npm run build`         | Bundle `src/` into `dist/` with tsdown (ESM + `.d.ts`)                   |
| `npm run type-check`    | `tsc --noEmit` (library and sample)                                      |
| `npm test`              | Unit tests with Vitest (PeerJS is replaced by a fake)                    |
| `npm run test:coverage` | Tests with coverage of `src/` (must stay at 100%; report in `coverage/`) |
| `npm run lint`          | oxlint and Prettier check                                                |
| `npm run format`        | Format with Prettier                                                     |
| `npm run sample`        | Start the sample page (Vite dev server)                                  |

### Sample page

`sample/` is a page for trying the library by hand: a host and any number of guests in one tab,
with buttons for every request, message, error and reconnection case. It imports the library
straight from `src/` and is not part of the package (`npm run build` bundles only `src/index.ts`,
and only `dist/` is published).

- `npm run sample` — dev server. Uses the real PeerJS (public signaling server and WebRTC). Open
  `?transport=fake` to use the in-memory fake of the tests instead (offline; can freeze or cut a
  link and drop the signaling server).
- `npm run sample:build` / `npm run sample:preview` — build into `sample/dist/` and serve it.

## License

[MIT](./LICENSE)
