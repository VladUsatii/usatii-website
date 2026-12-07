import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getEmployeeTimeHttp, postEmployeeTimeHttp } from "@/lib/employee-time/http";

export const GET = withPageAcl("/api/dashboard/time", "GET", (request) => getEmployeeTimeHttp(request));
export const POST = withPageAcl("/api/dashboard/time", "POST", (request) => postEmployeeTimeHttp(request));
