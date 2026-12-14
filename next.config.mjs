/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  serverExternalPackages: ['playwright', '@ffmpeg-installer/ffmpeg'],
  outputFileTracingIncludes: {
    '/api/ai/**': ['./public/templates/usatii-agreement/logo.png', './public/fonts/OpenSans-*.ttf'],
    '/api/dashboard/customers/*/vision-board': ['./public/nfc-tools.webp', './public/templates/usatii-agreement/logo.png', './public/fonts/OpenSans-*.ttf'],
    '/api/dashboard/catalog/*/image': ['./public/nfc-tools.webp'],
    '/api/dashboard/customers/*/entries/*/{proposal,agreement}': ['./public/nfc-tools.webp', './public/templates/usatii-agreement/**/*', './public/fonts/OpenSans-*.ttf'],
    '/api/**/automations/**': ['./src/lib/automations/runtime/**/*', './node_modules/@jitl/**/*', './node_modules/quickjs-emscripten-core/**/*', './node_modules/@bjorn3/browser_wasi_shim/**/*'],
    '/api/site-search': ['./src/app/**/page.js', './src/app/**/page.jsx', './public/case-studies/*.md'],
  },
  async redirects() {
    return [
      ...['brand', 'guides', 'home/press', 'media'].map(directory => ({
        source: `/${directory}/usatii-media:rest(.*)`,
        destination: `/${directory}/usatii:rest`,
        permanent: true,
      })),
      {
        source: '/trades',
        destination: '/construction',
        permanent: true,
      },
    ]
  },
  async headers() {
    return [
      {
        source: '/documentation/:path*.pdf',
        headers: [
          {
            key: 'Cache-Control',
            value:
              'public, max-age=0, s-maxage=31536000, stale-while-revalidate=86400',
          },
        ],
      },
      {
        source: '/media/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/home/client-logos/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ]
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'randomuser.me',
        pathname: '/api/portraits/**',
      },
      {
        protocol: 'https',
        hostname: 'i.postimg.cc',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'github.com',
        pathname: '/VladUsatii/usatii-website/blob/main/public/**',
      },
    ],
  },
};

export default nextConfig;
