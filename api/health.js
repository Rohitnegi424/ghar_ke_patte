export default function health(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    res.statusCode = 405
    res.end(JSON.stringify({ error: 'Use GET or HEAD for health checks.' }))
    return
  }
  res.statusCode = 200
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ status: 'ok' }))
}
