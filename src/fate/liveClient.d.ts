import type { ConnectLiveStreamOptions, LiveClient } from 'void/live/client';

// `.fate/client.generated.ts` passes fate's `LiveConnector` (`url: string | URL`) as `live`,
// but with `routing.typedRoutes` Void types `connectLiveStream` as `RequestUrl | URL`, so
// strictFunctionTypes rejects the generated call. This overload accepts what fate passes.
declare module 'void/live/client' {
  export function connectLiveStream(
    url: string | URL,
    options?: ConnectLiveStreamOptions,
  ): LiveClient;
}
