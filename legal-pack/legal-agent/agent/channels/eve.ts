import { disableRoute } from "eve/channels";

// The default eve HTTP channel exposes the model's raw reply. Disable it so
// the guarded route in legal-guard.ts is the only normal ask path.
export default disableRoute();
