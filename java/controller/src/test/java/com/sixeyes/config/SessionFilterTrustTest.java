package com.sixeyes.config;

import com.sixeyes.service.SessionService;
import org.junit.jupiter.api.AfterEach;
import org.mockito.Mockito;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Set;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class SessionFilterTrustTest {

    private static final String HOST = "home-pc.tail75a5c1.ts.net";

    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    private String userFor(Consumer<MockHttpServletRequest> tweak) throws Exception {
        SessionFilter filter = new SessionFilter(Mockito.mock(SessionService.class));
        ReflectionTestUtils.setField(filter, "trustNetwork", true);
        ReflectionTestUtils.setField(filter, "trustedHosts", Set.of("localhost", HOST));
        ReflectionTestUtils.setField(filter, "adminUsername", "admin");
        ReflectionTestUtils.setField(filter, "cookieName", "sixeyes_session");

        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/torrents/addFile");
        req.setRemoteAddr("127.0.0.1");
        req.setServerName(HOST);
        tweak.accept(req);
        SecurityContextHolder.clearContext();
        filter.doFilter(req, new MockHttpServletResponse(), new MockFilterChain());
        var auth = SecurityContextHolder.getContext().getAuthentication();
        return auth == null ? null : auth.getName();
    }

    @Test
    void trustsTailnetRequest() throws Exception {
        assertEquals("admin", userFor(r -> {}));
        assertEquals("admin", userFor(r -> r.addHeader("Origin", "https://" + HOST)));
    }

    @Test
    void refusesEverythingElse() throws Exception {
        assertNull(userFor(r -> r.addHeader("Cf-Connecting-Ip", "1.2.3.4")), "cloudflare tunnel");
        assertNull(userFor(r -> r.setRemoteAddr("100.73.10.82")), "non-loopback peer");
        assertNull(userFor(r -> r.setServerName("evil.example")), "dns rebinding");
        assertNull(userFor(r -> r.addHeader("Origin", "https://evil.example")), "csrf");
        assertNull(userFor(r -> r.addHeader("Origin", "null")), "opaque origin");
    }
}
