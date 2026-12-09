/* Keep Ledger's translator without exposing a partial standalone-suite host. */
(function () {
  'use strict';
  const { i18n } = window.VO;
  const app = window.L.app;
  const init = app.init;
  delete window.VO;
  app.init = () => i18n.whenReady(init);
})();
