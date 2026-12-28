package com.sixeyes.config;

import com.sixeyes.service.SessionService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * Authenticates from the session cookie. Replaces the old Bearer-token filter: the token
 * is no longer readable by JavaScript, so an XSS in the dashboard cannot lift it.
 */
@Component
@RequiredArgsConstructor
public class SessionFilter extends OncePerRequestFilter {

    private final SessionService sessionService;

    @Value("${session.cookie-name:sixeyes_session}")
    private String cookieName;

    @Value("${cloudflare.access.require-assertion:false}")
    private boolean requireAccessAssertion;

    /** Every caller that can reach the port is trusted. Only for a loopback + tailnet-only deploy. */
    @Value("${auth.trust-network:false}")
    private boolean trustNetwork;

    /** Host names the trusted network is served under; anything else falls back to the cookie. */
    @Value("${auth.trusted-hosts:localhost,127.0.0.1}")
    private Set<String> trustedHosts;

    @Value("${admin.username}")
    private String adminUsername;

    /** Set by Cloudflare Access on every request it forwards. */
    private static final String CF_ASSERTION_HEADER = "Cf-Access-Jwt-Assertion";

    /** Set by Cloudflare on every request a tunnel forwards. */
    private static final String CF_CLIENT_IP_HEADER = "Cf-Connecting-Ip";

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {

        // Refuse anything that did not come through Access. Off by default: while the
        // origin is bound to loopback, only this machine can reach it at all, and a local
        // attacker has already won. Turn on if server.address is widened past loopback.
        if (requireAccessAssertion && request.getHeader(CF_ASSERTION_HEADER) == null) {
            response.sendError(HttpServletResponse.SC_FORBIDDEN, "Cloudflare Access required");
            return;
        }

        if (trustNetwork && isTrustedNetworkCaller(request)) {
            authenticate(request, adminUsername);
        } else {
            readCookie(request)
                    .flatMap(sessionService::validate)
                    .ifPresent(session -> authenticate(request, session.getUsername()));
        }

        chain.doFilter(request, response);
    }

    /**
     * Tailnet-only deploy: tailscale serve forwards raw TCP to Caddy on loopback, so a
     * loopback peer is a tailnet device (or this machine). Each check closes one hole:
     * - Cf-Connecting-Ip: a revived Cloudflare tunnel never inherits this trust.
     * - loopback peer: trust dies if server.address is ever widened past loopback.
     * - Host allowlist: a DNS-rebinding page in a local browser cannot borrow it.
     * - Origin allowlist: no cookie means no SameSite, so this is the CSRF guard
     *   (a cross-site multipart POST needs no preflight).
     */
    private boolean isTrustedNetworkCaller(HttpServletRequest request) {
        if (request.getHeader(CF_CLIENT_IP_HEADER) != null) {
            return false;
        }
        try {
            if (!InetAddress.getByName(request.getRemoteAddr()).isLoopbackAddress()) {
                return false;
            }
        } catch (UnknownHostException e) {
            return false;
        }
        if (!trustedHosts.contains(request.getServerName())) {
            return false;
        }
        String origin = request.getHeader("Origin");
        if (origin == null) {
            return true; // same-origin GETs and non-browser clients (tvdash)
        }
        try {
            String host = URI.create(origin).getHost();
            return host != null && trustedHosts.contains(host);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static void authenticate(HttpServletRequest request, String username) {
        var auth = new UsernamePasswordAuthenticationToken(username, null, List.of());
        auth.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
        SecurityContextHolder.getContext().setAuthentication(auth);
    }

    private Optional<String> readCookie(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return Optional.empty();
        }
        return Arrays.stream(cookies)
                .filter(c -> cookieName.equals(c.getName()))
                .map(Cookie::getValue)
                .filter(v -> v != null && !v.isBlank())
                .findFirst();
    }
}
