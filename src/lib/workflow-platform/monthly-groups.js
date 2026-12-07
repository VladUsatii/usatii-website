import "server-only";
import { workFlowId, workFlowRank } from "./ids";
import { getWorkFlowSql } from "./db";

const bugBoard = "4d7cc929-1ba5-482a-bca2-652456c3d576";
const roadmapBoard = "278370b5-da36-4482-a7c8-54adc55bd992";
const reportedAtColumn = "23bc7b12-bd02-4be8-bfd8-18116b6df2b8";
const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "long", year: "numeric", timeZone: "America/New_York",
});

export function itemMonth(boardId, input, now = new Date()) {
  if (input?.parentItemId || (boardId !== bugBoard && boardId !== roadmapBoard)) return null;
  const reportedAt = boardId === bugBoard && (input?.values?.[reportedAtColumn] || input?.values?.reported_at);
  return monthFormat.format(reportedAt ? new Date(reportedAt) : now);
}

export async function ensureMonthlyGroup(sql, board, title) {
  const findGroup = () => sql`SELECT * FROM work_flow.groups WHERE board_id=${board.id}
    AND state='active' AND title=${title} ORDER BY rank,id LIMIT 1`;
  const [existing] = await findGroup();
  if (existing) return existing;
  const [created] = await sql`WITH created AS (
    INSERT INTO work_flow.groups(id,organization_id,board_id,title,color,rank,idempotency_key)
    VALUES(${workFlowId()},${board.organization_id},${board.id},${title},'#64748B',
      ${workFlowRank(Date.now())},${'calendar-month:'+title})
    ON CONFLICT DO NOTHING RETURNING *)
    , changed AS (UPDATE work_flow.boards SET revision=revision+1,updated_at=now()
      WHERE id IN (SELECT board_id FROM created))
    SELECT * FROM created`;
  return created || (await findGroup())[0];
}

export async function rollOverMonthlyBoards() {
  const sql = getWorkFlowSql();
  const title = monthFormat.format(new Date());
  const boards = await sql`SELECT id,organization_id FROM work_flow.boards b
    WHERE id IN (${bugBoard},${roadmapBoard}) AND state='active'
    AND NOT EXISTS (SELECT 1 FROM work_flow.groups g WHERE g.board_id=b.id AND g.title=${title} AND g.state='active')`;
  for (const board of boards) await ensureMonthlyGroup(sql, board, title);
}
