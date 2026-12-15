// UI kit page for the screenshot harness: renders the shared primitives (src/renderer/components/ui) so they can be
// shot and audited like app screens. Not shipped. Screen "ui-kit-*" in tests/ui-shots/scenarios.cjs.
import "material-symbols/outlined.css";
import "~assets/app.css";
import { createApp } from "vue";
import Kit from "./Kit.vue";

createApp(Kit).mount("#app");
