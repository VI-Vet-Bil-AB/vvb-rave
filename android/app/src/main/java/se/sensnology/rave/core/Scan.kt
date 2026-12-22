package se.sensnology.rave.core

/**
 * Scanning a document for Files (the page's `scan` message, or the launcher's *Scan* shortcut):
 * Google's document scanner (Play services) gives one PDF; without it, the camera takes one
 * picture per page. Either way the files go back to the page, which asks for the folder and the
 * name and uploads them as any other upload.
 */
object Scan {
    /** Pages the document scanner takes at most. */
    const val MAX_SCANNER_PAGES = 50

    /** Pictures the camera fallback takes at most. */
    const val MAX_PHOTOS = 20

    /** One file (the PDF, a picture) and all of a scan together; the page gets them as base64. */
    const val MAX_FILE_BYTES = 40L * 1024 * 1024
    const val MAX_TOTAL_BYTES = 50L * 1024 * 1024

    /** The request id of a scan the app started itself (the shortcut): the page takes it as new. */
    const val APP_STARTED = ""

    /** Statuses of `scan-result`. */
    enum class Status(val wire: String) { OK("ok"), CANCELLED("cancelled"), BUSY("busy"), UNSUPPORTED("unsupported"), TOO_LARGE("too-large"), ERROR("error") }

    /** How the files were made: the document scanner, or the camera fallback. */
    enum class Method(val wire: String) { SCANNER("scanner"), CAMERA("camera") }

    /** Where a scan starts. */
    enum class Start { SCANNER, CAMERA }

    /**
     * The document scanner needs Google Play services; without them (a phone without Google, or
     * services too old or turned off) the camera goes at once instead of waiting for a failure.
     */
    fun start(playServicesReady: Boolean): Start = if (playServicesReady) Start.SCANNER else Start.CAMERA

    /** Whether the camera may take one more page after [count] pictures of [total] bytes. */
    fun canAddPhoto(count: Int, total: Long): Boolean = count < MAX_PHOTOS && total < MAX_TOTAL_BYTES

    /** Whether files of these sizes may go to the page. */
    fun fits(sizes: List<Long>): Boolean = sizes.isNotEmpty() && sizes.all { it in 1..MAX_FILE_BYTES } && sizes.sum() <= MAX_TOTAL_BYTES

    /** The name of a picture from the camera fallback (the page names the upload itself). */
    fun photoName(index: Int): String = "scan-${index + 1}.jpg"

    const val PDF_NAME = "scan.pdf"

    /** A request id from the page: short, printable. */
    fun isSafeId(id: String?): Boolean = id != null && id.length in 1..100 && id.none { it.isWhitespace() || it.isISOControl() }
}
