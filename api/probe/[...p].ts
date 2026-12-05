import type { VercelRequest, VercelResponse } from "@vercel/node";

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("cache-control", "no-store");
  res.status(200).json({
    probe: true,
    url: req.url,
    query: req.query,
    path: (req.query as Record<string, unknown>).p,
  });
}
