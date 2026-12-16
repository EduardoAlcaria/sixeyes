package com.sixeyes.service;

import com.sixeyes.model.CatalogGame;
import com.sixeyes.repo.CatalogGameRepository;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.when;

class SpaceServiceTest {

    private static final long GB = 1L << 30;
    private static final String HASH = "b75387cecc3d5ff4bff8b86f564e9e87c4b31b32";
    private static final String MAGNET = "magnet:?xt=urn:btih:" + HASH;

    private final PythonClientService python = mock(PythonClientService.class);
    private final CatalogGameRepository catalog = mock(CatalogGameRepository.class);
    private final SpaceService space = spy(new SpaceService(python, catalog));

    private void game(String repack, String original) {
        CatalogGame g = new CatalogGame();
        g.setRepackSize(repack);
        g.setOriginalSize(original);
        when(catalog.findByInfoHash(HASH)).thenReturn(List.of(g));
    }

    private void free(String path, long gb) {
        doReturn(gb * GB).when(space).free(path);
    }

    @Test
    void readsTheSizesThePagesUse() {
        assertThat(SpaceService.parseSize("2 GB")).isEqualTo(2 * GB);
        assertThat(SpaceService.parseSize("1,5 GB")).isEqualTo(GB + GB / 2);
        assertThat(SpaceService.parseSize("512 MB/1.2 GB")).isEqualTo(GB / 2);
        assertThat(SpaceService.parseSize(null)).isNull();
        assertThat(SpaceService.parseSize("soon")).isNull();
    }

    @Test
    void downloadFitsButInstallDoesNot() {
        game("40 GB", "200 GB");
        free("D:\\dl", 125);
        free("C:\\games", 190);

        var c = space.check(MAGNET, "D:\\dl", "C:\\games", List.of());

        assertThat(c.downloadFits()).isTrue();
        assertThat(c.installFits()).isFalse();
        assertThat(space.downloadShortage(MAGNET, "D:\\dl", List.of())).isNull();
        assertThat(space.installShortage(MAGNET, "C:\\games"))
                .isEqualTo("Not enough space to install: needs 200.0 GB on C:, 190.0 GB free");
    }

    @Test
    void sameDriveHasToHoldTheRepackAndTheGame() {
        game("40 GB", "80 GB");
        free("D:\\dl", 100);
        free("d:\\games", 100);

        var c = space.check(MAGNET, "D:\\dl", "d:\\games", List.of());

        assertThat(c.downloadFits()).isTrue();
        assertThat(c.installNeeds()).isEqualTo(120 * GB);
        assertThat(c.installFits()).isFalse();
    }

    @Test
    void skippedPartsDoNotCount() {
        when(python.postJson(anyString(), any())).thenReturn(Map.of("ready", true, "totalBytes", 100 * GB,
                "parts", List.of(Map.of("part", "fg-optional-bonus", "bytes", 30 * GB))));
        free("D:\\dl", 80);

        assertThat(space.downloadShortage(MAGNET, "D:\\dl", List.of())).isNotNull();
        assertThat(space.downloadShortage(MAGNET, "D:\\dl", List.of("fg-optional-bonus"))).isNull();
    }

    @Test
    void unknownSizeOrNetworkFolderNeverBlocks() {
        assertThat(space.downloadShortage(MAGNET, "D:\\dl", List.of())).isNull();
        assertThat(space.free("\\\\host\\share")).isNull();
    }
}
