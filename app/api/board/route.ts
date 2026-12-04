import { getBoard } from "@/lib/signal";

export const dynamic = "force-dynamic";

/** Board as JSON: same data as the page, for alerts and third parties. Contains no API key. */
export async function GET() {
  const board = await getBoard();
  return Response.json(board, { headers: { "Cache-Control": "public, max-age=30" } });
}
