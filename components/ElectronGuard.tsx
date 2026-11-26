"use client";

import { useEffect } from "react";

// Landing page hanya untuk web. Di app desktop langsung ke halaman masuk.
// Juga cegah drag-drop file di luar dropzone menavigasi Chromium ke file:///.
export default function ElectronGuard() {
  useEffect(() => {
    if (/Electron/i.test(navigator.userAgent) && window.location.pathname === "/") {
      window.location.replace("/login");
    }

    const handleDragOver = (e: DragEvent) => {
      if (!e.defaultPrevented) {
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "none";
        }
      }
    };

    const handleDrop = (e: DragEvent) => {
      if (!e.defaultPrevented) {
        e.preventDefault();
      }
    };

    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("drop", handleDrop);
    return () => {
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("drop", handleDrop);
    };
  }, []);

  return null;
}
