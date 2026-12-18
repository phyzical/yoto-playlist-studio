export async function readRuntimeClientId() {
  const response = await fetch(`${import.meta.env.BASE_URL}runtime-client-id.txt`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load runtime configuration (${response.status}).`);
  return (await response.text()).trim();
}
