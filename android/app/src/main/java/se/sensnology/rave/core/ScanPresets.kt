package se.sensnology.rave.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Scan folders (Settings → Files on the server): the page sends the user's list as
 * `scan-presets` after `ready` and whenever it changes; the app keeps it and makes a launcher
 * shortcut of each ("Scan to Private"), next to the static *Scan*. Such a shortcut starts a scan
 * whose `scan-result` carries the preset's id, and the page saves it into that folder.
 */
object ScanPresets {
    /** Entries the server allows; anything past them is dropped. */
    const val MAX_PRESETS = 12

    /** Characters of a name (the server's limit). */
    const val MAX_NAME_CHARS = 40

    /** The shortcut ids are this and the preset id (static ones are `scan`, `change_server`). */
    const val SHORTCUT_PREFIX = "scan-preset-"

    /** Static shortcuts in res/xml/shortcuts.xml: they count against the launcher's limit. */
    const val STATIC_SHORTCUTS = 2

    data class Preset(val id: String, val name: String)

    /** A preset id: what the server makes (letters, digits, `-`, `_`; at most 32). */
    fun isSafeId(id: String?): Boolean =
        id != null && id.length in 1..32 && id.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it == '-' || it == '_' }

    /** The list from the page (or from storage), checked; null when it is not a list at all. */
    fun parse(array: JSONArray?): List<Preset>? {
        array ?: return null
        val out = ArrayList<Preset>()
        for (i in 0 until array.length()) {
            val o = array.optJSONObject(i) ?: continue
            val id = (o.opt("id") as? String)?.takeIf { isSafeId(it) } ?: continue
            val name = (o.opt("name") as? String)?.let(::cleanName) ?: continue
            if (out.any { it.id == id }) continue
            out += Preset(id, name)
            if (out.size == MAX_PRESETS) break
        }
        return out
    }

    private fun cleanName(name: String): String? {
        val n = name.split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")
        return n.takeIf { it.isNotEmpty() && it.none { c -> c.isISOControl() } }?.take(MAX_NAME_CHARS)
    }

    /** For the app's own storage. */
    fun encode(presets: List<Preset>): String =
        JSONArray().apply { presets.forEach { put(JSONObject().put("id", it.id).put("name", it.name)) } }.toString()

    fun decode(stored: String?): List<Preset> = try {
        stored?.let { parse(JSONArray(it)) } ?: emptyList()
    } catch (_: JSONException) {
        emptyList()
    }

    /**
     * The presets that get a launcher shortcut: in the user's order, as many as the launcher
     * takes ([maxPerActivity], static shortcuts included) beside the static ones.
     */
    fun forLauncher(presets: List<Preset>, maxPerActivity: Int): List<Preset> =
        presets.take((maxPerActivity - STATIC_SHORTCUTS).coerceAtLeast(0))

    fun shortcutId(preset: Preset): String = SHORTCUT_PREFIX + preset.id

    /** The preset of a shortcut id of ours, else null. */
    fun presetOfShortcut(shortcutId: String): String? =
        shortcutId.removePrefix(SHORTCUT_PREFIX).takeIf { shortcutId.startsWith(SHORTCUT_PREFIX) && isSafeId(it) }

    /**
     * Shortcuts of presets the user had before and has no more: a copy pinned to the home
     * screen is turned off with a note instead of starting a scan for a preset that is not
     * there. (A preset only past the launcher's limit keeps its pinned copy working.)
     */
    fun gone(before: List<Preset>, now: List<Preset>): List<String> =
        before.filter { b -> now.none { it.id == b.id } }.map { shortcutId(it) }
}
