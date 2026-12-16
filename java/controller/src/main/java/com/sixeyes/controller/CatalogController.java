package com.sixeyes.controller;

import com.sixeyes.dto.response.CatalogGameResponse;
import com.sixeyes.service.CatalogService;
import com.sixeyes.service.SpaceService;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/catalog")
@RequiredArgsConstructor
public class CatalogController {

    private final CatalogService catalogService;

    @GetMapping("/search")
    public ResponseEntity<Page<CatalogGameResponse>> search(
            @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "24") int size
    ) {
        return ResponseEntity.ok(catalogService.search(q, Math.max(page, 0),
                Math.clamp(size, 1, 100)));
    }

    @GetMapping("/game")
    public ResponseEntity<CatalogGameResponse> game(@RequestParam String url) {
        return ResponseEntity.ok(catalogService.getDetails(url));
    }

    @GetMapping("/game/parts")
    public ResponseEntity<Object> parts(@RequestParam String url) {
        return ResponseEntity.ok(catalogService.optionalParts(url));
    }

    @GetMapping("/game/space")
    public ResponseEntity<SpaceService.SpaceCheck> space(
            @RequestParam String url,
            @RequestParam(required = false) String downloadPath,
            @RequestParam(required = false) String installPath,
            @RequestParam(required = false) List<String> skipParts
    ) {
        return ResponseEntity.ok(catalogService.space(url, downloadPath, installPath, skipParts));
    }

    @PostMapping("/refresh")
    public ResponseEntity<Map<String, String>> refresh() {
        catalogService.triggerRefresh();
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .body(Map.of("status", "crawl started"));
    }
}
