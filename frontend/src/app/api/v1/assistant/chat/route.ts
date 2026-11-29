import { NextRequest } from "next/server";
import { POST as v1Post } from "../../[...path]/route";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return v1Post(req, { params: Promise.resolve({ path: ["assistant", "chat"] }) });
}
