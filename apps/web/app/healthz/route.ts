// For the cluster: is this server able to answer? It does not call the gateway, because the shop has
// its own page to say that the rest is down.
export const GET = () => new Response('ok');
