package se.sensnology.rave.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScanPresetsTest {
    private val private = ScanPresets.Preset("a1b2c3", "Private")
    private val company = ScanPresets.Preset("d4e5f6", "Company")

    @Test
    fun parsesThePresetMessage() {
        val msg = """{"type":"scan-presets","presets":[{"id":"a1b2c3","name":"Private"},{"id":"d4e5f6","name":"  Company  "}]}"""
        assertEquals(PageMessage.ScanPresetList(listOf(private, company)), BridgeProtocol.parse(msg))
        assertEquals(PageMessage.ScanPresetList(emptyList()), BridgeProtocol.parse("""{"type":"scan-presets","presets":[]}"""))
        // Not a list: nothing (the app keeps what it has).
        assertNull(BridgeProtocol.parse("""{"type":"scan-presets"}"""))
        assertNull(BridgeProtocol.parse("""{"type":"scan-presets","presets":"x"}"""))
    }

    @Test
    fun dropsBadEntriesAndKeepsTheOrder() {
        val list = JSONArray(
            """[
            {"id":"a1b2c3","name":"Private"},
            {"id":"bad id","name":"Space in id"},
            {"id":"${"x".repeat(33)}","name":"Long id"},
            {"id":"n1","name":"   "},
            {"id":"n2","name":"Bell\u0007"},
            {"id":"n3"},
            {"name":"No id"},
            "not an object",
            {"id":"a1b2c3","name":"Same id again"},
            {"id":"d4e5f6","name":"Company"}
            ]""",
        )
        assertEquals(listOf(private, company), ScanPresets.parse(list))
        val long = ScanPresets.parse(JSONArray().put(JSONObject().put("id", "l").put("name", "y".repeat(60))))!!
        assertEquals(ScanPresets.MAX_NAME_CHARS, long[0].name.length)
        val many = JSONArray().apply { repeat(20) { put(JSONObject().put("id", "p$it").put("name", "P$it")) } }
        assertEquals((0 until ScanPresets.MAX_PRESETS).map { "p$it" }, ScanPresets.parse(many)!!.map { it.id })
    }

    @Test
    fun storesAndReadsBack() {
        val stored = ScanPresets.encode(listOf(private, company))
        assertEquals(listOf(private, company), ScanPresets.decode(stored))
        assertEquals(emptyList<ScanPresets.Preset>(), ScanPresets.decode(null))
        assertEquals(emptyList<ScanPresets.Preset>(), ScanPresets.decode("{broken"))
    }

    @Test
    fun theLauncherGetsWhatFitsBesideTheStaticShortcuts() {
        val five = (1..5).map { ScanPresets.Preset("p$it", "P$it") }
        assertEquals(five.take(3), ScanPresets.forLauncher(five, maxPerActivity = 5))
        assertEquals(five, ScanPresets.forLauncher(five, maxPerActivity = 15))
        assertEquals(emptyList<ScanPresets.Preset>(), ScanPresets.forLauncher(five, maxPerActivity = 1))
    }

    @Test
    fun shortcutIdsAndPresetsRemoved() {
        assertEquals("scan-preset-a1b2c3", ScanPresets.shortcutId(private))
        assertEquals("a1b2c3", ScanPresets.presetOfShortcut("scan-preset-a1b2c3"))
        assertNull(ScanPresets.presetOfShortcut("scan"))
        assertNull(ScanPresets.presetOfShortcut("change_server"))
        assertEquals(listOf("scan-preset-a1b2c3"), ScanPresets.gone(listOf(private, company), listOf(company)))
        assertEquals(emptyList<String>(), ScanPresets.gone(listOf(private), listOf(private.copy(name = "Home"), company)))
        assertTrue(ScanPresets.isSafeId("abc_DEF-123"))
        assertFalse(ScanPresets.isSafeId(""))
        assertFalse(ScanPresets.isSafeId("a/b"))
    }

    @Test
    fun aPresetShortcutsScanSaysWhichPreset() {
        val ok = JSONObject(BridgeProtocol.scanResult(Scan.APP_STARTED, Scan.Status.CANCELLED, Scan.Method.SCANNER, preset = "a1b2c3"))
        assertEquals("", ok.getString("id"))
        assertEquals("a1b2c3", ok.getString("preset"))
        assertFalse(JSONObject(BridgeProtocol.scanResult("scan-1", Scan.Status.BUSY)).has("preset"))
    }
}
