"use strict";
(() => {
  // src/mobile/worker.ts
  var scope = globalThis;
  scope.addEventListener("push", (event) => {
    event.waitUntil(scope.registration.showNotification("DSH", { body: "\u7ED1\u5B9A\u7684\u4F1A\u8BDD\u6709\u66F4\u65B0\u3002", tag: "dsh-session" }));
  });
  scope.addEventListener("notificationclick", (event) => {
    event.notification?.close();
    event.waitUntil(scope.clients.openWindow(scope.registration.scope));
  });
})();
