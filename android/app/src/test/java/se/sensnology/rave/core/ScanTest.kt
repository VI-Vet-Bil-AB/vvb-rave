package se.sensnology.rave.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class ScanTest {
    @Test
    fun parsesTheScanRequest() {
        assertEquals(PageMessage.ScanStart("scan-1"), BridgeProtocol.parse("""{"type":"scan","id":"scan-1"}"""))
        assertNull(BridgeProtocol.parse("""{"type":"scan"}"""))
        assertNull(BridgeProtocol.parse("""{"type":"scan","id":""}"""))
        assertNull(BridgeProtocol.parse("""{"type":"scan","id":"a b"}"""))
        assertNull(BridgeProtocol.parse("""{"type":"scan","id":42}"""))
        assertNull(BridgeProtocol.parse("""{"type":"scan","id":"${"x".repeat(101)}"}"""))
    }

    @Test
    fun resultCarriesTheFilesOnlyWhenOk() {
        val pdf = Attachment("scan.pdf", "application/pdf", byteArrayOf(1, 2, 3))
        val ok = JSONObject(BridgeProtocol.scanResult("scan-1", Scan.Status.OK, Scan.Method.SCANNER, listOf(pdf)))
        assertEquals("scan-result", ok.getString("type"))
        assertEquals("scan-1", ok.getString("id"))
        assertEquals("ok", ok.getString("status"))
        assertEquals("scanner", ok.getString("method"))
        val file = ok.getJSONArray("files").getJSONObject(0)
        assertEquals("scan.pdf", file.getString("name"))
        assertEquals("application/pdf", file.getString("type"))
        assertEquals(listOf<Byte>(1, 2, 3), Base64.getDecoder().decode(file.getString("data")).toList())

        val cancelled = JSONObject(BridgeProtocol.scanResult("scan-1", Scan.Status.CANCELLED, Scan.Method.CAMERA, listOf(pdf)))
        assertEquals("cancelled", cancelled.getString("status"))
        assertEquals("camera", cancelled.getString("method"))
        assertFalse(cancelled.has("files"))

        val busy = JSONObject(BridgeProtocol.scanResult("scan-2", Scan.Status.BUSY))
        assertFalse(busy.has("method"))
        assertEquals("too-large", Scan.Status.TOO_LARGE.wire)
        // The shortcut's scan: no request from the page.
        assertEquals("", JSONObject(BridgeProtocol.scanResult(Scan.APP_STARTED, Scan.Status.OK, Scan.Method.SCANNER, listOf(pdf))).getString("id"))
    }

    @Test
    fun theCameraGoesWithoutPlayServices() {
        assertEquals(Scan.Start.SCANNER, Scan.start(playServicesReady = true))
        assertEquals(Scan.Start.CAMERA, Scan.start(playServicesReady = false))
    }

    @Test
    fun limits() {
        assertTrue(Scan.canAddPhoto(0, 0))
        assertTrue(Scan.canAddPhoto(Scan.MAX_PHOTOS - 1, 1000))
        assertFalse(Scan.canAddPhoto(Scan.MAX_PHOTOS, 0))
        assertFalse(Scan.canAddPhoto(1, Scan.MAX_TOTAL_BYTES))

        assertTrue(Scan.fits(listOf(1L, 2L)))
        assertFalse(Scan.fits(emptyList()))
        assertFalse(Scan.fits(listOf(0L)))
        assertFalse(Scan.fits(listOf(Scan.MAX_FILE_BYTES + 1)))
        assertFalse(Scan.fits(listOf(Scan.MAX_FILE_BYTES, Scan.MAX_FILE_BYTES)))

        assertEquals("scan-1.jpg", Scan.photoName(0))
        assertEquals("scan-12.jpg", Scan.photoName(11))
    }
}
