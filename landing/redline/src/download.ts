export const downloadPath = '/engineering/snoop/download';
const repository = 'splitintech/snoop';
const latest = `https://api.github.com/repos/${repository}/releases/latest`;

// Keep the landing page independent of GitHub availability. Only an explicit
// download request resolves the stable release. GitHub serves the DMG bytes.
export async function snoopDownload(): Promise<Response> {
  let destination = '/engineering/snoop#mac-release';
  let ttl = 60;
  try {
    const response = await globalThis.fetch(latest, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SplitIn-Snoop-Download' },
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok) {
      const release = await response.json();
      const tag = release.tag_name;
      if (release.draft === false && release.prerelease === false && /^v\d+\.\d+\.\d+$/.test(tag)) {
        // Match Snoop's distribution script, including the release version and architecture.
        const name = `Snoop_${tag.slice(1)}_aarch64.dmg`;
        const url = `https://github.com/${repository}/releases/download/${tag}/${name}`;
        if (
          release.assets.some(
            (asset: { name: string; state: string; size: number; browser_download_url: string }) =>
              asset.name === name &&
              asset.state === 'uploaded' &&
              asset.size > 0 &&
              asset.browser_download_url === url,
          )
        ) {
          destination = url;
          ttl = 300;
        }
      }
    } else if (response.status !== 404) {
      throw new Error('Release lookup failed');
    }
  } catch {
    destination = '/engineering/snoop#mac-retry';
    ttl = 0;
  }

  return new Response(null, {
    status: 307,
    headers: {
      Location: destination,
      'Cache-Control': 'no-store',
      'Vercel-CDN-Cache-Control': ttl ? `public, s-maxage=${ttl}` : 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
