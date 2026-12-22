import { cp, mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(source, 'dist')
const origin = 'https://proarh4d.com'
const shopName = 'Proarh.4d Shop'
const defaultImage = '/assets/proarh4d.ro-512x512.png'
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const publicFiles = ['.nojekyll', 'CNAME', 'index.html', 'product.html', '404.html', 'terms.html', 'privacy.html', 'privacy-robotic-lawn-mower.html', 'privacy-sarpanta.html', 'robots.txt']

function escapeMarkup(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return String(value).replace(/[&<>"']/g, character => entities[character])
}

function summary(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

function productImage(product) {
  const candidates = [productCovers[product.id], product.imagine_url, ...(Array.isArray(product.imagini) ? product.imagini : [])]
  for (const candidate of candidates.filter(Boolean)) {
    try {
      const url = new URL(candidate, origin)
      if (url.protocol === 'https:' && !url.username && !url.password) return url.href
    } catch {
      // Other catalog images may still be usable.
    }
  }
  return new URL(defaultImage, origin).href
}

function productPage(template, product) {
  const name = summary(String(product.nume || '').split(' / ')[0]) || 'Revit product'
  const description = summary(product.descriere_scurta) || summary(product.descriere) || name + ' from ' + shopName + '.'
  const page = origin + '/products/' + product.id + '.html'
  const title = escapeMarkup(name + ' | ' + shopName)
  const snippet = escapeMarkup(description.length > 220 ? description.slice(0, 219).trimEnd() + '…' : description)
  const image = escapeMarkup(productImage(product))

  return template
    .replace(/^  <meta (?:name="(?:description|robots)"|property="og:[^"]+")[^\n]*\n/gm, '')
    .replace(/  <title>[^<]+<\/title>/, () => [
      '  <title>' + title + '</title>',
      '  <meta name="description" content="' + snippet + '">',
      '  <link rel="canonical" href="' + page + '">',
      '  <meta property="og:type" content="website">',
      '  <meta property="og:site_name" content="' + shopName + '">',
      '  <meta property="og:title" content="' + title + '">',
      '  <meta property="og:description" content="' + snippet + '">',
      '  <meta property="og:image" content="' + image + '">',
      '  <meta property="og:image:alt" content="' + escapeMarkup(name) + '">',
      '  <meta property="og:url" content="' + page + '">',
      '  <meta name="twitter:card" content="summary_large_image">',
      '  <meta name="twitter:title" content="' + title + '">',
      '  <meta name="twitter:description" content="' + snippet + '">',
      '  <meta name="twitter:image" content="' + image + '">',
    ].join('\n'))
    .replace('id="product"', 'id="product" data-product-id="' + product.id + '"')
}

async function loadCatalog(snapshot) {
  if (snapshot) return JSON.parse(await readFile(resolve(snapshot), 'utf8'))

  const configScript = await readFile(join(source, 'assets/config.js'), 'utf8')
  const config = JSON.parse(configScript.slice(configScript.indexOf('{'), configScript.lastIndexOf('}') + 1))
  const products = []
  for (let offset = 0; ; offset += 100) {
    const endpoint = new URL('/rest/v1/products', config.supabaseUrl)
    endpoint.search = new URLSearchParams({
      activ: 'eq.true',
      select: 'id,nume,descriere_scurta,descriere,imagine_url,imagini',
      order: 'id.asc',
      limit: '100',
      offset: String(offset),
    })
    const response = await fetch(endpoint, {
      headers: { apikey: config.supabaseKey, Authorization: 'Bearer ' + config.supabaseKey },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error('The public catalog returned HTTP ' + response.status)
    const rows = await response.json()
    if (!Array.isArray(rows)) throw new Error('The public catalog returned an unexpected response')
    products.push(...rows)
    if (rows.length < 100) return products
  }
}

const directProducts = JSON.parse(await readFile(join(source, 'scripts/direct-products.json'), 'utf8'))
if (!Array.isArray(directProducts)) throw new Error('Expected an array of direct-download products')
const productAliases = new Map()
for (const product of directProducts) {
  if (product.pret !== 0 || !/^\/assets\/downloads\/[a-z0-9-]+\.zip$/.test(product.download_url) ||
      !/^\/assets\/products\/[a-z0-9-]+\.jpg$/.test(product.imagine_url)) {
    throw new Error('Invalid direct-download product: ' + product.nume)
  }
  for (const asset of [product.imagine_url, product.download_url]) {
    if (!(await stat(join(source, asset.slice(1)))).isFile()) throw new Error('Missing product asset: ' + asset)
  }
  const replacedId = product.replaces_catalog_product_id
  if (replacedId === undefined) continue
  if (typeof replacedId !== 'string' || !uuid.test(replacedId) || replacedId !== replacedId.toLowerCase() ||
      productAliases.has(replacedId) || directProducts.some(candidate => String(candidate.id).toLowerCase() === replacedId)) {
    throw new Error('Invalid shared catalog product to replace: ' + replacedId)
  }
  productAliases.set(replacedId, String(product.id).toLowerCase())
}

const productCovers = JSON.parse(await readFile(join(source, 'scripts/product-covers.json'), 'utf8'))
if (!productCovers || typeof productCovers !== 'object' || Array.isArray(productCovers)) {
  throw new Error('Expected product covers keyed by product ID')
}
for (const [id, image] of Object.entries(productCovers)) {
  if (!uuid.test(id) || id !== id.toLowerCase() || typeof image !== 'string' ||
      !/^\/assets\/products\/[a-z0-9-]+\.jpg$/.test(image)) {
    throw new Error('Invalid product cover: ' + id)
  }
  if (!(await stat(join(source, image.slice(1)))).isFile()) throw new Error('Missing product cover: ' + image)
}

const rows = await loadCatalog(process.argv[2])
if (!Array.isArray(rows)) throw new Error('Expected a product array')
const products = [...rows, ...directProducts].map(product => {
  if (typeof product?.id !== 'string' || !uuid.test(product.id)) throw new Error('The catalog contains an invalid product ID')
  return { ...product, id: product.id.toLowerCase() }
}).filter(product => !productAliases.has(product.id)).sort((a, b) => a.id.localeCompare(b.id))
const ids = new Set(products.map(product => product.id))
if (ids.size !== products.length) throw new Error('The catalog contains duplicate product IDs')

const template = await readFile(join(source, 'product.html'), 'utf8')
const pages = products.map(product => ({
  name: product.id + '.html',
  html: productPage(template, product),
}))
const redirects = [...productAliases].map(([previousId, id]) => {
  const path = '/products/' + id + '.html'
  return {
    name: previousId + '.html',
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Product moved | Proarh.4d Shop</title>
  <link rel="canonical" href="${origin + path}">
  <meta name="robots" content="noindex,follow">
  <meta http-equiv="refresh" content="0;url=${path}">
</head>
<body><a href="${path}">View product</a></body>
</html>
`,
  }
})
const productDirectory = join(output, 'products')
await mkdir(productDirectory, { recursive: true })
await cp(join(source, 'assets'), join(output, 'assets'), { recursive: true })
for (const file of publicFiles) {
  await cp(join(source, file), join(output, file))
}

for (const name of await readdir(productDirectory)) {
  if (name.endsWith('.html') && uuid.test(name.slice(0, -5)) &&
      !ids.has(name.slice(0, -5)) && !productAliases.has(name.slice(0, -5))) {
    await unlink(join(productDirectory, name))
  }
}
for (const page of [...pages, ...redirects]) {
  await writeFile(join(productDirectory, page.name), page.html)
}

await writeFile(join(output, 'assets/product-pages.js'), [
  'window.SHOP_PRODUCT_PAGES = ' + JSON.stringify([...ids]),
  'window.SHOP_DIRECT_PRODUCTS = ' + JSON.stringify(directProducts),
  'window.SHOP_PRODUCT_COVERS = ' + JSON.stringify(productCovers),
  'window.SHOP_PRODUCT_ALIASES = ' + JSON.stringify(Object.fromEntries(productAliases)),
  '',
].join('\n'))
const urls = ['/', '/terms.html', '/privacy.html', ...pages.map(page => '/products/' + page.name)]
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...urls.map(path => '  <url><loc>' + origin + escapeMarkup(path) + '</loc></url>'),
  '</urlset>',
  '',
].join('\n')
await writeFile(join(output, 'sitemap.xml'), sitemap)
console.log('Built ' + products.length + ' product pages and ' + urls.length + ' sitemap entries in dist/')

