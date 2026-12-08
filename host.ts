// bb-plugin-antigravity — host daemon entry.
//
// bb runs provider turns on the host through the plugin's own bridge. ACP is
// one protocol for many agents, so we reuse the SDK's generic ACP bridge; the
// launch spec registered in server.ts tells it to start `agy acp` with our
// dialect (see src/dialect.ts), registered here at module load as the SDK
// requires.
import { experimental_registerAcpDialect } from "@get-bb/plugin-sdk/provider-bridge/acp";

import { antigravityDialect } from "./src/dialect.ts";

experimental_registerAcpDialect(antigravityDialect);

export { experimental_acpProviderBridge as experimental_providerBridge } from "@get-bb/plugin-sdk/provider-bridge/acp";
