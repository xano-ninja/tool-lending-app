// The one contract: endpoint paths and request types come from the generated
// route manifest, and response *types* from your xanosdk query defs. Never
// hand-type a URL or a request body: change a def and everything here follows.
//
// Keep the backend out of the browser bundle:
//   • Paths and verbs: `routePath()` / `ROUTES` from xano/routes.gen.ts, plain data
//     generated from the defs (`npm run xano:routes`; dev, build and typecheck
//     regenerate it). Never import a def as a VALUE for its getPath()/verb:
//     its s.*/c.* factory calls run at module load, so one import pulls in the
//     backend graph it references and the SDK runtime that builds it.
//   • Request types: `RouteInputs["<VERB> <name>"]` from the same file
//     (`ChannelInputs` / `MessageInputs` for realtime), types only. For
//     runtime validation, `npx xanosdk marketplace install zod` adds zod
//     schemas under the same keys.
//   • Response types: `import type` the def. InferResponse erases to nothing.
//

import { fileUrl, type InferResponse, type XanoFileRef } from "@xano/sdk";
import type { itemLoansQuery, loansQuery } from "../../../xano/api/admin_loans.js";
import type { clearItemPhotoQuery, itemQuery, itemsQuery, setItemPhotoQuery } from "../../../xano/api/items.js";
import type { myBorrowingQuery, myLoansQuery, requestLoanQuery } from "../../../xano/api/loans.js";
import type {
  liftSuspensionQuery,
  memberLoansQuery,
  membersQuery,
  suspendMemberQuery,
} from "../../../xano/api/members.js";
import type { addNoteQuery } from "../../../xano/api/notes.js";
import type {
  joinWaitlistQuery,
  leaveWaitlistQuery,
  myWaitlistQuery,
  itemWaitlistQuery,
  removeWaitlistEntryQuery,
} from "../../../xano/api/waitlist.js";
import type { loginQuery, meQuery } from "@xano-sdk/auth";
import { ROUTES, routePath, type RouteInputs } from "../../../xano/routes.gen.js";

// Types the global the deploy injects, for every file in the project: the
// documented `window.XANO_HOST` reads compile anywhere. `undefined` in dev.
declare global {
  interface Window {
    XANO_HOST?: string;
  }
}

/**
 * The deployed Xano backend's base URL. Injected as `window.XANO_HOST` by
 * `npx xanosdk deploy <entry> --static <dir>`, or read from `VITE_XANO_HOST` in dev.
 * Empty string when neither is set (the UI runs with no backend).
 */
export const XANO_HOST: string =
  (typeof window !== "undefined" && window.XANO_HOST) ||
  import.meta.env.VITE_XANO_HOST ||
  "";

export function photoUrl(photo: XanoFileRef | null | undefined): string | null {
  return fileUrl(photo, XANO_HOST);
}

export type ItemFilters = RouteInputs["GET items"];
export type Item = InferResponse<typeof itemsQuery>[number];

export async function listItems(filters: ItemFilters = {}): Promise<Item[]> {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.status) params.set("status", filters.status);
  const qs = params.size ? `?${params}` : "";
  const res = await fetch(XANO_HOST + routePath("GET items") + qs, {
    method: ROUTES["GET items"].verb,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export type Member = InferResponse<typeof membersQuery>[number];
type ItemDetailResponse = InferResponse<typeof itemQuery>;
export type ItemDetail = Omit<ItemDetailResponse, "notes"> & {
  notes: (Omit<ItemDetailResponse["notes"][number], "author"> & { author: string | null })[];
};
export type ConditionNote = InferResponse<typeof addNoteQuery>;
export type Loan = InferResponse<typeof requestLoanQuery>;
export type LoanRequest = RouteInputs["POST loans"];
export type MyLoan = Omit<InferResponse<typeof myLoansQuery>[number], "item_name"> & {
  item_name: string | null;
};
export type WaitlistEntry = InferResponse<typeof joinWaitlistQuery>;
export type MyWaitlistEntry = Omit<InferResponse<typeof myWaitlistQuery>[number], "item_name"> & {
  item_name: string | null;
};
export type ItemWaitlistEntry = Omit<InferResponse<typeof itemWaitlistQuery>[number], "user_name"> & {
  user_name: string | null;
};
export type LoanFilters = RouteInputs["GET loans"];
export type AdminLoan = Omit<InferResponse<typeof loansQuery>[number], "item_name" | "user_name" | "suspension_id"> & {
  item_name: string | null;
  user_name: string | null;
  suspension_id: number | null;
};
export type ItemLoan = Omit<InferResponse<typeof itemLoansQuery>[number], "user_name"> & {
  user_name: string | null;
};
type MemberLoansResponse = InferResponse<typeof memberLoansQuery>;
export type MemberLoans = Omit<MemberLoansResponse, "loans" | "waitlist"> & {
  loans: (Omit<MemberLoansResponse["loans"][number], "item_name"> & { item_name: string | null })[];
  waitlist: (Omit<MemberLoansResponse["waitlist"][number], "item_name"> & { item_name: string | null })[];
};
export type BorrowingStatus = InferResponse<typeof myBorrowingQuery>;
export type Suspension = InferResponse<typeof suspendMemberQuery>;
export type SuspendInput = Omit<RouteInputs["POST members/{id}/suspension"], "id">;
export type ItemInput = RouteInputs["POST items"];
export type Credentials = RouteInputs["POST auth/login"];
export type SignupInput = RouteInputs["POST auth/signup"];
export type Session = InferResponse<typeof loginQuery>;
export type Me = NonNullable<InferResponse<typeof meQuery>>;

const TOKEN_KEY = "token";

export function getToken(): string | null {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(TOKEN_KEY);
}

export function logout() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(
  route: keyof typeof ROUTES,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const multipart = body instanceof FormData;
  if (body !== undefined && !multipart) headers["Content-Type"] = "application/json";
  const res = await fetch(XANO_HOST + path, {
    method: ROUTES[route].verb,
    headers,
    body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

async function authenticate(session: Promise<Session>): Promise<Session> {
  const s = await session;
  localStorage.setItem(TOKEN_KEY, s.authToken);
  return s;
}

export function login(input: Credentials) {
  return authenticate(request("POST auth/login", routePath("POST auth/login"), input));
}

export function signup(input: SignupInput) {
  return authenticate(request("POST auth/signup", routePath("POST auth/signup"), input));
}

export function me() {
  return request<Me>("GET auth/me", routePath("GET auth/me"));
}

export function getItem(id: number) {
  return request<ItemDetail>("GET items/{id}", routePath("GET items/{id}", { id }));
}

export function createItem(input: RouteInputs["POST items"]) {
  return request<Item>("POST items", routePath("POST items"), input);
}

export function updateItem(id: number, input: Omit<RouteInputs["PATCH items/{id}"], "id">) {
  return request<Item>(
    "PATCH items/{id}",
    routePath("PATCH items/{id}", { id }),
    input,
  );
}

const PHOTO_FIELD: keyof RouteInputs["POST items/{id}/photo"] = "photo";

export function uploadItemPhoto(id: number, file: File) {
  const form = new FormData();
  form.append(PHOTO_FIELD, file);
  return request<InferResponse<typeof setItemPhotoQuery>>(
    "POST items/{id}/photo",
    routePath("POST items/{id}/photo", { id }),
    form,
  );
}

export function clearItemPhoto(id: number) {
  return request<InferResponse<typeof clearItemPhotoQuery>>(
    "DELETE items/{id}/photo",
    routePath("DELETE items/{id}/photo", { id }),
  );
}

export type PhotoChange = File | "remove" | "keep";

export async function savePhoto(id: number, change: PhotoChange) {
  if (change === "remove") await clearItemPhoto(id);
  else if (change !== "keep") await uploadItemPhoto(id, change);
}

export function requestLoan(input: LoanRequest) {
  return request<Loan>("POST loans", routePath("POST loans"), input);
}

export function myLoans() {
  return request<MyLoan[]>("GET me/loans", routePath("GET me/loans"));
}

export function myBorrowing() {
  return request<BorrowingStatus>("GET me/borrowing", routePath("GET me/borrowing"));
}

export function cancelLoan(id: number) {
  return request<Loan>("PATCH loans/{id}/cancel", routePath("PATCH loans/{id}/cancel", { id }));
}

export function joinWaitlist(id: number) {
  return request<WaitlistEntry>(
    "POST items/{id}/waitlist",
    routePath("POST items/{id}/waitlist", { id }),
  );
}

export function leaveWaitlist(id: number) {
  return request<InferResponse<typeof leaveWaitlistQuery>>(
    "DELETE items/{id}/waitlist",
    routePath("DELETE items/{id}/waitlist", { id }),
  );
}

export function removeWaitlistEntry(id: number) {
  return request<InferResponse<typeof removeWaitlistEntryQuery>>(
    "DELETE waitlist/{id}",
    routePath("DELETE waitlist/{id}", { id }),
  );
}

export function myWaitlist() {
  return request<MyWaitlistEntry[]>("GET me/waitlist", routePath("GET me/waitlist"));
}

export function addNote(id: number, input: Omit<RouteInputs["POST items/{id}/notes"], "id">) {
  return request<ConditionNote>(
    "POST items/{id}/notes",
    routePath("POST items/{id}/notes", { id }),
    input,
  );
}

export function listLoans(filters: LoanFilters = {}) {
  const qs = filters.status ? `?status=${filters.status}` : "";
  return request<AdminLoan[]>("GET loans", routePath("GET loans") + qs);
}

export function itemLoans(id: number) {
  return request<ItemLoan[]>("GET items/{id}/loans", routePath("GET items/{id}/loans", { id }));
}

export type LoanAction = "approve" | "reject" | "checkout" | "return";

export function actOnLoan(id: number, action: LoanAction) {
  const route = `PATCH loans/{id}/${action}` as const;
  return request<Loan>(route, routePath(route, { id }));
}

export function rejectLoan(id: number, input: Omit<RouteInputs["PATCH loans/{id}/reject"], "id">) {
  return request<Loan>(
    "PATCH loans/{id}/reject",
    routePath("PATCH loans/{id}/reject", { id }),
    input,
  );
}

export type ReturnInput = Omit<RouteInputs["PATCH loans/{id}/return"], "id">;

export function returnLoan(id: number, input: ReturnInput) {
  return request<Loan>(
    "PATCH loans/{id}/return",
    routePath("PATCH loans/{id}/return", { id }),
    input,
  );
}

export function extendLoan(id: number, input: Omit<RouteInputs["PATCH loans/{id}/extend"], "id">) {
  return request<Loan>(
    "PATCH loans/{id}/extend",
    routePath("PATCH loans/{id}/extend", { id }),
    input,
  );
}

export function memberLoans(id: number) {
  return request<MemberLoans>(
    "GET members/{id}/loans",
    routePath("GET members/{id}/loans", { id }),
  );
}

export function itemWaitlist(id: number) {
  return request<ItemWaitlistEntry[]>(
    "GET items/{id}/waitlist",
    routePath("GET items/{id}/waitlist", { id }),
  );
}

export function listMembers() {
  return request<Member[]>("GET members", routePath("GET members"));
}

export function suspendMember(id: number, input: SuspendInput) {
  return request<Suspension>(
    "POST members/{id}/suspension",
    routePath("POST members/{id}/suspension", { id }),
    input,
  );
}

export function liftSuspension(id: number) {
  return request<InferResponse<typeof liftSuspensionQuery>>(
    "DELETE members/{id}/suspension",
    routePath("DELETE members/{id}/suspension", { id }),
  );
}
