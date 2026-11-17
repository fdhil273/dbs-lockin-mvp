"use client";

import { useEffect } from "react";

// Landing page hanya untuk web. Di app desktop langsung ke halaman masuk.
export default function ElectronGuard() {
  useEffect(() => {
    if (!/Electron/i.test(navigator.userAgent)) return;
    if (window.location.pathname === "/") window.location.replace("/login");
  }, []);
  return null;
}
