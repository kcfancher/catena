// Minimal stand-in so store.ts / download.ts can run under plain Node for tests.
export const normalizePath = (p: string): string => p;
export class App {}

type Req = { url: string; headers?: Record<string, string>; throw?: boolean };
type Res = { status: number; text: string };
/** tests install a fake network here */
export const net: { handler: (req: Req) => Res } = {
  handler: () => ({ status: 599, text: "no network in tests" }),
};
export const requestUrl = async (req: Req): Promise<Res> => net.handler(req);
