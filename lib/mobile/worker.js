"use strict";
(() => {
  // src/mobile/worker.ts
  var scope = globalThis;
  scope.addEventListener("push", (event) => {
    event.waitUntil(scope.registration.showNotification("DSH", { body: "DSH \u4EFB\u52A1\u5DF2\u5B8C\u6210\u3002", tag: "dsh-session" }));
  });
  scope.addEventListener("notificationclick", (event) => {
    event.notification?.close();
    event.waitUntil(scope.clients.openWindow(scope.registration.scope));
  });
})();
