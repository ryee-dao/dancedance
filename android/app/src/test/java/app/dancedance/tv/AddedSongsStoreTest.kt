package app.dancedance.tv

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

class AddedSongsStoreTest {
    private fun withFile(body: (File) -> Unit) {
        val dir = java.nio.file.Files.createTempDirectory("added").toFile()
        try {
            body(File(dir, "added-songs.json"))
        } finally {
            dir.deleteRecursively()
        }
    }

    private fun song(id: String, artist: String = "Pooh Shiesty", title: String = "Back in Blood (feat. Lil Durk)", genre: String = "") =
        AddedSongsStore.Song(id, title, artist, "2026-11-01T10:00:00Z", 132, "Pooh Shiesty - Back In Blood (Lyrics)", "Lyrics Hub", "lyric", genre)

    // Exactly what an earlier app version wrote: no genre field.
    private val oldFormat = """[{"videoId":"AAAAAAAAAAA","title":"Back in Blood (feat. Lil Durk)","artist":"Pooh Shiesty",""" +
        """"addedAt":"2026-11-01T10:00:00Z","durationSec":132,"videoTitle":"Back In Blood","channel":"Lyrics Hub","tier":"lyric"},""" +
        """{"videoId":"BBBBBBBBBBB","title":"Take On Me","artist":"a-ha","addedAt":"2026-11-02T10:00:00Z","durationSec":225,""" +
        """"videoTitle":"a-ha - Take On Me (Official Video)","channel":"a-ha","tier":"music-video"}]"""

    @Test fun oldEntriesWithoutAGenreStillLoad() = withFile { f ->
        f.writeText(oldFormat)
        val songs = AddedSongsStore(f).list()
        assertEquals(listOf("AAAAAAAAAAA", "BBBBBBBBBBB"), songs.map { it.videoId })
        assertEquals(listOf("", ""), songs.map { it.genre })
        val json = AddedSongsStore(f).toJson()
        assertFalse(json.getJSONObject(0).has("genre"))
        assertEquals("music-video", json.getJSONObject(1).getString("note"))
    }

    @Test fun genreIsStoredAndSentToThePage() = withFile { f ->
        val store = AddedSongsStore(f)
        assertTrue(store.add(song("AAAAAAAAAAA", genre = "Hip-Hop/Rap")))
        val reread = AddedSongsStore(f)
        assertEquals("Hip-Hop/Rap", reread.list().single().genre)
        assertEquals("Hip-Hop/Rap", reread.toJson().getJSONObject(0).getString("genre"))
    }

    @Test fun aBadStoredGenreIsDropped() = withFile { f ->
        f.writeText(oldFormat.replaceFirst("\"tier\":\"lyric\"", "\"tier\":\"lyric\",\"genre\":42"))
        assertEquals("", AddedSongsStore(f).list()[0].genre)
    }

    @Test fun updateGenre() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertTrue(store.updateGenre("AAAAAAAAAAA", " Hip-Hop/Rap ", "2026-11-13T00:00:00Z"))
        // A miss is remembered for the backfill, but never shown to the page.
        assertTrue(store.updateGenre("BBBBBBBBBBB", null, "2026-11-13T00:00:00Z"))
        assertFalse(store.updateGenre("CCCCCCCCCCC", "Pop", "x")) // not there
        assertFalse(store.updateGenre("AAAAAAAAAAA", "Pop", "x")) // already has one
        val reread = AddedSongsStore(f).list()
        assertEquals("Hip-Hop/Rap", reread[0].genre)
        assertEquals("", reread[1].genre)
        assertEquals("2026-11-13T00:00:00Z", reread[1].genreTriedAt)
        assertFalse(AddedSongsStore(f).toJson().getJSONObject(1).has("genreTriedAt"))
        assertTrue(JSONArray(f.readText()).getJSONObject(1).has("genreTriedAt"))
    }

    // --- multi-source genres (bridge v7) ---------------------------------------------------------

    private val lookup = """{"genres":["hip hop","trap","drill"],"sources":{"wikipedia":{"status":"found","at":"2026-11-14T00:00:00Z",""" +
        """"genres":["Hip hop","drill","trap"],"ref":"Back in Blood"},"theaudiodb":{"status":"none","at":"2026-11-14T00:00:00Z",""" +
        """"reason":"no track"}},"complete":true,"at":"2026-11-14T00:00:00Z"}"""

    @Test fun oldEntriesHaveNoGenresAndSendNone() = withFile { f ->
        f.writeText(oldFormat)
        val songs = AddedSongsStore(f).list()
        assertEquals(listOf(emptyList<String>(), emptyList()), songs.map { it.genres })
        val json = AddedSongsStore(f).toJson().getJSONObject(0)
        assertFalse(json.has("genres"))
        assertFalse(json.has("genreLookup"))
    }

    @Test fun genresRoundTripAndReachThePage() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertTrue(store.updateGenres("AAAAAAAAAAA", lookup))
        val reread = AddedSongsStore(f)
        val s = reread.list()[0]
        assertEquals(listOf("hip hop", "trap", "drill"), s.genres)
        val page = reread.toJson().getJSONObject(0)
        assertEquals("trap", page.getJSONArray("genres").getString(1))
        assertEquals("Back in Blood", page.getJSONObject("genreLookup").getJSONObject("sources").getJSONObject("wikipedia").getString("ref"))
        // The other song is untouched.
        assertTrue(reread.list()[1].genres.isEmpty())
        // A later empty lookup (all sources failed) replaces it: the page retries those itself.
        assertTrue(store.updateGenres("AAAAAAAAAAA", """{"genres":[],"sources":{},"complete":false,"at":"x"}"""))
        assertTrue(AddedSongsStore(f).list()[0].genres.isEmpty())
        assertFalse(AddedSongsStore(f).toJson().getJSONObject(0).has("genres"))
        assertTrue(AddedSongsStore(f).toJson().getJSONObject(0).has("genreLookup"))
    }

    @Test fun badGenreInputIsRefusedOrCleaned() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertFalse(store.updateGenres("CCCCCCCCCCC", lookup)) // no such song
        assertFalse(store.updateGenres("AAAAAAAAAAA", "not json"))
        assertFalse(store.updateGenres("AAAAAAAAAAA", "{\"genres\":[\"" + "x".repeat(AddedSongsStore.MAX_LOOKUP_CHARS) + "\"]}"))
        val long = "y".repeat(61)
        assertTrue(store.updateGenres("AAAAAAAAAAA", """{"genres":[" pop ",42,"pop","","\u0001x","$long","rock","a","b","c","d","e","f","g"]}"""))
        assertEquals(listOf("pop", "rock", "a", "b", "c", "d", "e", "f"), AddedSongsStore(f).list()[0].genres)
        // A hand-edited file with bad genre fields still loads.
        f.writeText(oldFormat.replaceFirst("\"tier\":\"lyric\"", "\"tier\":\"lyric\",\"genres\":\"pop\",\"genreLookup\":3"))
        val s = AddedSongsStore(f).list()[0]
        assertTrue(s.genres.isEmpty())
        assertEquals("", s.genreLookup)
    }

    private val levelLookup = """{"genres":["hip hop","trap","drill"],"artistGenres":["rap"," Memphis rap "],"genreLevels":["song","album"," Artist "]}"""

    @Test fun artistGenresAndLevelsRoundTrip() = withFile { f ->
        f.writeText(oldFormat)
        assertTrue(AddedSongsStore(f).updateGenres("AAAAAAAAAAA", levelLookup))
        val reread = AddedSongsStore(f)
        val s = reread.list()[0]
        assertEquals(listOf("rap", "Memphis rap"), s.artistGenres)
        assertEquals(listOf("song", "album", "artist"), s.genreLevels)
        val page = reread.toJson().getJSONObject(0)
        assertEquals("Memphis rap", page.getJSONArray("artistGenres").getString(1))
        assertEquals("album", page.getJSONArray("genreLevels").getString(1))
    }

    @Test fun oldLookupsAndFilesHaveNoArtistGenresOrLevels() = withFile { f ->
        f.writeText(oldFormat)
        assertTrue(AddedSongsStore(f).list().all { it.artistGenres.isEmpty() && it.genreLevels.isEmpty() })
        assertTrue(AddedSongsStore(f).updateGenres("AAAAAAAAAAA", lookup))
        val reread = AddedSongsStore(f)
        assertTrue(reread.list()[0].artistGenres.isEmpty())
        assertTrue(reread.list()[0].genreLevels.isEmpty())
        val page = reread.toJson().getJSONObject(0)
        assertFalse(page.has("artistGenres"))
        assertFalse(page.has("genreLevels"))
    }

    @Test fun mismatchedOrInvalidLevelsAreDroppedButGenresStay() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertTrue(store.updateGenres("AAAAAAAAAAA", """{"genres":["hip hop","trap"],"genreLevels":["song"]}"""))
        assertEquals(listOf("hip hop", "trap"), AddedSongsStore(f).list()[0].genres)
        assertTrue(AddedSongsStore(f).list()[0].genreLevels.isEmpty())
        assertTrue(store.updateGenres("AAAAAAAAAAA", """{"genres":["hip hop","trap"],"genreLevels":["song","track"]}"""))
        assertEquals(listOf("hip hop", "trap"), AddedSongsStore(f).list()[0].genres)
        assertTrue(AddedSongsStore(f).list()[0].genreLevels.isEmpty())
        assertFalse(AddedSongsStore(f).toJson().getJSONObject(0).has("genreLevels"))
    }

    @Test fun theItunesBackfillKeepsMultiSourceGenres() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertTrue(store.updateGenres("AAAAAAAAAAA", lookup))
        assertTrue(store.updateGenre("AAAAAAAAAAA", "Hip-Hop/Rap", "2026-11-13T00:00:00Z"))
        val s = AddedSongsStore(f).list()[0]
        assertEquals("Hip-Hop/Rap", s.genre)
        assertEquals(listOf("hip hop", "trap", "drill"), s.genres)
    }

    // --- song previews (bridge v8) --------------------------------------------------------------

    private val preview = "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/36/ed/d6/x/mzaf_1.plus.aac.p.m4a"

    /** Same cases as cleanPreviewUrl's in src/beat/cloud.test.ts, plus the other parts of the rule. */
    @Test fun previewLinksMustBeHttpsOnApplesHosts() {
        assertEquals(preview, AddedSongsStore.cleanPreviewUrl(preview))
        assertEquals("https://is1-ssl.mzstatic.com/a.m4a", AddedSongsStore.cleanPreviewUrl("https://is1-ssl.mzstatic.com/a.m4a"))
        for (bad in listOf(
            "http://audio-ssl.itunes.apple.com/x.m4a", "https://evil.example/x.m4a", "javascript:alert(1)", 42, null, "",
            "https://apple.com.evil.example/x.m4a", "https://notapple.com/x.m4a", "https://user:pw@audio-ssl.itunes.apple.com/x.m4a",
            "https://audio-ssl.itunes.apple.com:8443/x.m4a", "https://audio-ssl.itunes.apple.com/" + "x".repeat(500),
        )) assertEquals("$bad", "", AddedSongsStore.cleanPreviewUrl(bad))
    }

    @Test fun oldEntriesHaveNoPreviewAndSendNone() = withFile { f ->
        f.writeText(oldFormat)
        assertTrue(AddedSongsStore(f).list().all { it.previewUrl.isEmpty() && it.previewTried.isEmpty() })
        val page = AddedSongsStore(f).toJson().getJSONObject(0)
        assertFalse(page.has("previewUrl"))
        assertFalse(page.has("previewTried"))
    }

    @Test fun previewFoundOrMissedIsStoredAndSentToThePage() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertTrue(store.updatePreview("AAAAAAAAAAA", preview, null))
        assertTrue(store.updatePreview("BBBBBBBBBBB", "", "2026-11-20T00:00:00Z"))
        val reread = AddedSongsStore(f)
        assertEquals(preview, reread.list()[0].previewUrl)
        assertEquals("2026-11-20T00:00:00Z", reread.list()[1].previewTried)
        val page = reread.toJson()
        assertEquals(preview, page.getJSONObject(0).getString("previewUrl"))
        assertFalse(page.getJSONObject(0).has("previewTried"))
        // The page needs the miss's date to know when to ask again.
        assertEquals("2026-11-20T00:00:00Z", page.getJSONObject(1).getString("previewTried"))
        // A later miss never replaces a link; a later find replaces a miss.
        assertFalse(store.updatePreview("AAAAAAAAAAA", "", "2026-12-20T00:00:00Z"))
        assertEquals(preview, AddedSongsStore(f).list()[0].previewUrl)
        assertTrue(store.updatePreview("BBBBBBBBBBB", preview, ""))
        assertEquals(preview to "", AddedSongsStore(f).list()[1].let { it.previewUrl to it.previewTried })
        // Nothing new: nothing saved, nobody told.
        assertFalse(store.updatePreview("BBBBBBBBBBB", preview, ""))
    }

    @Test fun badPreviewInputIsRefused() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertFalse(store.updatePreview("CCCCCCCCCCC", preview, null)) // no such song
        assertFalse(store.updatePreview("AAAAAAAAAAA", "https://evil.example/x.m4a", null))
        assertFalse(store.updatePreview("AAAAAAAAAAA", "", "yesterday"))
        assertFalse(store.updatePreview("AAAAAAAAAAA", null, null))
        assertTrue(AddedSongsStore(f).list()[0].let { it.previewUrl.isEmpty() && it.previewTried.isEmpty() })
        // A hand-edited file with a bad link or date still loads, without them.
        f.writeText(oldFormat.replaceFirst("\"tier\":\"lyric\"", "\"tier\":\"lyric\",\"previewUrl\":\"http://x.example/a\",\"previewTried\":7"))
        assertTrue(AddedSongsStore(f).list()[0].let { it.previewUrl.isEmpty() && it.previewTried.isEmpty() })
    }

    @Test fun addingASongAgainKeepsItsPreview() = withFile { f ->
        val store = AddedSongsStore(f)
        store.add(song("AAAAAAAAAAA"))
        store.add(song("BBBBBBBBBBB", title = "Other"))
        assertTrue(store.updatePreview("AAAAAAAAAAA", preview, null))
        assertFalse(store.add(song("AAAAAAAAAAA"))) // moved to the newest position
        val songs = AddedSongsStore(f).list()
        assertEquals(listOf("BBBBBBBBBBB", "AAAAAAAAAAA"), songs.map { it.videoId })
        assertEquals(preview, songs[1].previewUrl)
    }

    @Test fun previewsDontDisturbGenres() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        assertTrue(store.updateGenres("AAAAAAAAAAA", lookup))
        assertTrue(store.updatePreview("AAAAAAAAAAA", preview, null))
        assertTrue(store.updateGenre("AAAAAAAAAAA", "Hip-Hop/Rap", "2026-11-13T00:00:00Z"))
        val s = AddedSongsStore(f).list()[0]
        assertEquals(listOf("hip hop", "trap", "drill"), s.genres)
        assertEquals("Hip-Hop/Rap", s.genre)
        assertEquals(preview, s.previewUrl)
    }

    // --- backfill -----------------------------------------------------------------------------

    private val hits = SongPicker.parseItunes(ItunesFixtures.backInBlood)

    @Test fun backfillFindsSavesAndTellsThePage() = withFile { f ->
        f.writeText(oldFormat)
        val store = AddedSongsStore(f)
        val terms = mutableListOf<String>()
        var changed = 0
        val now = Instant.parse("2026-11-13T00:00:00Z")
        val b = GenreBackfill(store, { t -> synchronized(terms) { terms += t }; if (t.startsWith("Pooh")) hits else emptyList() }, { changed++ }, { now })
        assertEquals(1, runBlocking { b.run() })
        assertEquals(1, changed)
        // Only the search text goes out.
        assertEquals(setOf("Pooh Shiesty Back in Blood (feat. Lil Durk)", "a-ha Take On Me"), terms.toSet())
        val songs = AddedSongsStore(f).list()
        assertEquals("Hip-Hop/Rap", songs[0].genre)
        assertEquals(now.toString(), songs[1].genreTriedAt)

        // Next start: the found one is done, the miss isn't asked again for a while.
        terms.clear()
        assertEquals(0, runBlocking { b.run() })
        assertTrue(terms.isEmpty())
        val later = GenreBackfill(store, { t -> terms += t; emptyList() }, {}, { now.plusMillis(GenreBackfill.RETRY_MISS_MS) })
        runBlocking { later.run() }
        assertEquals(listOf("a-ha Take On Me"), terms)
    }

    @Test fun backfillToleratesFailures() = withFile { f ->
        val store = AddedSongsStore(f)
        (0 until 8).forEach { store.add(song("SONG%07d".format(it), title = "Song $it")) }
        val calls = java.util.concurrent.atomic.AtomicInteger()
        var changed = 0
        val offline = GenreBackfill(store, { calls.incrementAndGet(); throw java.io.IOException("offline") }, { changed++ })
        assertEquals(0, runBlocking { offline.run() })
        assertEquals(0, changed)
        // Gives up after a few failures in a row instead of trying every song.
        assertTrue("calls=$calls", calls.get() in GenreBackfill.MAX_FAILURES..GenreBackfill.MAX_FAILURES + 1)
        // Nothing was marked: all are tried again next time.
        assertEquals(8, offline.due().size)
        // A failure between successes doesn't stop the run.
        val n = java.util.concurrent.atomic.AtomicInteger()
        val flaky = GenreBackfill(store, { t ->
            if (n.getAndIncrement() == 1) throw java.io.IOException("blip")
            hits.map { it.copy(title = t.removePrefix("Pooh Shiesty ")) }
        }, { changed++ })
        assertEquals(7, runBlocking { flaky.run() })
        assertEquals(1, changed)
        assertEquals(1, flaky.due().size)
    }
}
