import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Expense Tracker',
    short_name: 'Expenses',
    description: 'Track your daily expenses with ease',
    start_url: '/',
    display: 'standalone',
    background_color: '#080a0f',
    theme_color: '#080a0f',
    icons: [
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
      { src: '/flavicon.png', sizes: '50x50', type: 'image/png' },
    ],
  }
}
