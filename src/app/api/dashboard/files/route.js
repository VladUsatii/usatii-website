import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { filesGET, filesPOST } from "@/lib/files/routes";
export const GET = withPageAcl("/api/dashboard/files", "GET", filesGET);
export const POST = withPageAcl("/api/dashboard/files", "POST", filesPOST);
