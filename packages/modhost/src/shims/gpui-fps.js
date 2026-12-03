// `gpui-fps`: Herdr's performance HUD measures the Herdr window's own frames, which a device does not have, so here it
// is inert: `fps_monitor()` is an empty element, showing and hiding change nothing, and the HUD is never up.

import { element } from "../runtime.js";

export const fps_monitor = () => element("div");
export const show_fps_monitor = () => undefined;
export const hide_fps_monitor = () => false;
export const fps_monitor_visible = () => false;
