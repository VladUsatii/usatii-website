import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { fileGET } from "@/lib/files/routes";
export const GET = withPageAcl("/api/dashboard/files/[ref]", "GET", fileGET);
