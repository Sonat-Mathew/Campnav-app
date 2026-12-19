// The Android app's bridge (absent in a browser).
export const native = window.CampnavNative || null;
export const nativeInfo = (() => { try { return native ? JSON.parse(native.info()) : null; } catch { return null; } })();
