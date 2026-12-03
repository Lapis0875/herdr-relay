// `websocket`: Herdr's capability-gated client sockets. The host has no network beyond its control port and the bridge
// relays no WebSocket, so `WebSocket.connect` rejects with `not supported remotely: websocket.WebSocket.connect`.

import { stub } from "./stub.js";

export const WebSocket = { connect: stub("websocket", "WebSocket.connect", { async: true }) };
