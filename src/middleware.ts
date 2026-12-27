import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { getJwtSecret } from "@/lib/env";

const JWT_SECRET = new TextEncoder().encode(getJwtSecret());

const PROTECTED_ROUTES = [
  "/dashboard",
  "/pos",
  "/products",
  "/categories",
  "/inventory",
  "/barcodes",
  "/sales",
  "/returns",
  "/customers",
  "/whatsapp",
  "/suppliers",
  "/purchases",
  "/expenses",
  "/reports",
  "/employees",
  "/settings",
  "/assistant",
];

/** Public storefront paths rewritten from dashboard URLs for guests */
const STOREFRONT_REWRITES: Record<string, string> = {
  "/products": "/store/products",
  "/categories": "/store/categories",
};

async function isValidSession(token: string): Promise<boolean> {
  try {
    await jwtVerify(token, JWT_SECRET);
    return true;
  } catch {
    return false;
  }
}

function isProtectedRoute(pathname: string): boolean {
  // Public storefront category detail pages live at /categories/[id]
  if (/^\/categories\/[^/]+$/.test(pathname)) {
    return false;
  }

  return PROTECTED_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

function isDashboardProductRoute(pathname: string): boolean {
  return /^\/products(?:\/|$)/.test(pathname);
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/_next/") || pathname.startsWith("/api/") || pathname.includes(".")) {
    return NextResponse.next();
  }

  const token = request.cookies.get("session")?.value;
  const hasValidSession = token ? await isValidSession(token) : false;

  if (!hasValidSession && STOREFRONT_REWRITES[pathname]) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = STOREFRONT_REWRITES[pathname];
    return NextResponse.rewrite(rewriteUrl);
  }

  if (!hasValidSession && pathname === "/products/new") {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", pathname);
    const response = NextResponse.redirect(loginUrl);
    if (token) {
      response.cookies.delete("session");
    }
    return response;
  }

  // Do not rewrite dashboard product routes to the storefront.
  // Only guest requests to the public storefront product page should be rewritten.
  const adminProductDetailMatch = pathname.match(/^\/products\/([^/]+)$/);
  if (!hasValidSession && adminProductDetailMatch && !token && !isDashboardProductRoute(pathname)) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = `/store/product/${adminProductDetailMatch[1]}`;
    return NextResponse.rewrite(rewriteUrl);
  }

  if (isProtectedRoute(pathname) && !hasValidSession) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", pathname);
    const response = NextResponse.redirect(loginUrl);
    if (token) {
      response.cookies.delete("session");
    }
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard",
    "/dashboard/:path*",
    "/pos",
    "/pos/:path*",
    "/products",
    "/products/:path*",
    "/categories",
    "/categories/:path*",
    "/inventory",
    "/inventory/:path*",
    "/barcodes",
    "/barcodes/:path*",
    "/sales",
    "/sales/:path*",
    "/returns",
    "/returns/:path*",
    "/customers",
    "/customers/:path*",
    "/whatsapp",
    "/whatsapp/:path*",
    "/suppliers",
    "/suppliers/:path*",
    "/purchases",
    "/purchases/:path*",
    "/expenses",
    "/expenses/:path*",
    "/reports",
    "/reports/:path*",
    "/employees",
    "/employees/:path*",
    "/settings",
    "/settings/:path*",
    "/assistant",
    "/assistant/:path*",
    "/login",
  ],
};
