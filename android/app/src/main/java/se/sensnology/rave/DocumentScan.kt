package se.sensnology.rave

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.provider.MediaStore
import android.util.Log
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.moduleinstall.InstallStatusListener
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.common.moduleinstall.ModuleInstallStatusUpdate
import com.google.mlkit.vision.documentscanner.GmsDocumentScanner
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import se.sensnology.rave.core.Attachment
import se.sensnology.rave.core.BridgeProtocol
import se.sensnology.rave.core.Scan
import java.io.File
import java.util.concurrent.ExecutorService

/**
 * *Scan* for Files: Google's document scanner (Play services; edges, perspective, cleanup, several
 * pages in one PDF, no camera permission in the app), else the camera, one picture per page. The
 * files go to the page as `scan-result` through [send]; the page asks where to put them and
 * uploads them. Create it while the activity is being created (it registers activity results).
 */
class DocumentScan(
    private val activity: ComponentActivity,
    private val io: ExecutorService,
    private val main: Handler,
    private val send: (String) -> Unit,
) {
    /** The scan running now: the page's request id ([Scan.APP_STARTED] for the shortcut). */
    private var requestId: String? = null
    /** The scan folder of the launcher shortcut that started the scan running now, if one did. */
    private var preset: String? = null
    private val photos = ArrayList<File>()
    private var photoTarget: Pair<File, Uri>? = null
    private var installListener: InstallStatusListener? = null
    private val installTimeout = Runnable { installDone(ok = false) }

    private val scannerLauncher = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        val req = takeRequest()
        val pdf = if (result.resultCode == Activity.RESULT_OK) {
            GmsDocumentScanningResult.fromActivityResultIntent(result.data)?.pdf
        } else {
            null
        }
        if (pdf == null) {
            send(resultMessage(req, Scan.Status.CANCELLED, Scan.Method.SCANNER))
            return@registerForActivityResult
        }
        val uri = pdf.uri
        deliver(req, Scan.Method.SCANNER, listOf(uri to Scan.PDF_NAME), "application/pdf") {
            // The scanner leaves its PDF in this app's cache.
            if (uri.scheme == "file") uri.path?.let { File(it).delete() }
        }
    }

    private val cameraLauncher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val target = photoTarget
        photoTarget = null
        if (result.resultCode == Activity.RESULT_OK && target != null && target.first.length() > 0) {
            photos += target.first
            askForNextPage()
        } else {
            target?.first?.delete()
            // Back from the camera: the pages taken so far are the scan.
            finishPhotos()
        }
    }

    /** Whether this phone can scan at all (the scanner, or at least a camera app). */
    fun isSupported(): Boolean = activity.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY)

    /**
     * Starts a scan for the page's request [id] (or [Scan.APP_STARTED], with the [preset] of a
     * scan folder's shortcut); one at a time.
     */
    fun start(id: String, preset: String? = null) {
        if (requestId != null) {
            if (id != Scan.APP_STARTED) send(BridgeProtocol.scanResult(id, Scan.Status.BUSY))
            return
        }
        requestId = id
        this.preset = preset.takeIf { id == Scan.APP_STARTED }
        photos.clear()
        when (Scan.start(playServicesReady())) {
            Scan.Start.SCANNER -> startScanner()
            Scan.Start.CAMERA -> takePhoto()
        }
    }

    /** The scan running now ends: its request id and preset. */
    private fun takeRequest(): Pair<String, String?> {
        val id = requestId ?: Scan.APP_STARTED
        val p = preset
        requestId = null
        preset = null
        return id to p
    }

    private fun resultMessage(req: Pair<String, String?>, status: Scan.Status, method: Scan.Method, files: List<Attachment> = emptyList()): String =
        BridgeProtocol.scanResult(req.first, status, method, files, req.second)

    private fun playServicesReady(): Boolean = try {
        GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(activity) == ConnectionResult.SUCCESS
    } catch (e: Exception) {
        Log.i(TAG, "Play services check failed: ${e.javaClass.simpleName}")
        false
    }

    // ------------------------------------------------------------ document scanner

    private fun scanner(): GmsDocumentScanner = GmsDocumentScanning.getClient(
        GmsDocumentScannerOptions.Builder()
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .setGalleryImportAllowed(true)
            .setPageLimit(Scan.MAX_SCANNER_PAGES)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
            .build(),
    )

    /**
     * The scanner is a Play services module, downloaded on first use: asked for (and waited for)
     * through ModuleInstallClient. Any failure on the way takes the camera instead.
     */
    private fun startScanner() {
        val scanner = scanner()
        val modules = ModuleInstall.getClient(activity)
        modules.areModulesAvailable(scanner)
            .addOnSuccessListener { response ->
                if (response.areModulesAvailable()) {
                    launchScanner(scanner)
                    return@addOnSuccessListener
                }
                toast(R.string.scan_downloading)
                val listener = InstallStatusListener { update ->
                    when (update.installState) {
                        ModuleInstallStatusUpdate.InstallState.STATE_COMPLETED -> installDone(ok = true)
                        ModuleInstallStatusUpdate.InstallState.STATE_FAILED,
                        ModuleInstallStatusUpdate.InstallState.STATE_CANCELED -> installDone(ok = false)
                        else -> Unit
                    }
                }
                installListener = listener
                main.postDelayed(installTimeout, INSTALL_TIMEOUT_MS)
                modules.installModules(ModuleInstallRequest.newBuilder().addApi(scanner).setListener(listener).build())
                    .addOnSuccessListener { if (it.areModulesAlreadyInstalled()) installDone(ok = true) }
                    .addOnFailureListener { e -> scannerUnavailable("module install", e) }
            }
            .addOnFailureListener { e -> scannerUnavailable("module check", e) }
    }

    private fun installDone(ok: Boolean) {
        val listener = installListener ?: return
        installListener = null
        main.removeCallbacks(installTimeout)
        ModuleInstall.getClient(activity).unregisterListener(listener)
        if (ok) launchScanner(scanner()) else scannerUnavailable("module install", null)
    }

    private fun launchScanner(scanner: GmsDocumentScanner) {
        if (activity.isFinishing || activity.isDestroyed) {
            requestId = null
            preset = null
            return
        }
        scanner.getStartScanIntent(activity)
            .addOnSuccessListener { sender ->
                try {
                    scannerLauncher.launch(IntentSenderRequest.Builder(sender).build())
                } catch (e: Exception) {
                    scannerUnavailable("launch", e)
                }
            }
            .addOnFailureListener { e -> scannerUnavailable("start", e) }
    }

    /** No document scanner here: the camera instead (the same request goes on). */
    private fun scannerUnavailable(step: String, e: Exception?) {
        val listener = installListener
        if (listener != null) {
            installListener = null
            main.removeCallbacks(installTimeout)
            ModuleInstall.getClient(activity).unregisterListener(listener)
        }
        Log.i(TAG, "Document scanner unavailable ($step): ${e?.javaClass?.simpleName ?: "failed"}; using the camera")
        if (requestId != null) takePhoto()
    }

    // ------------------------------------------------------------ camera fallback

    /** One picture to a new file in cache/capture/ (no CAMERA permission: the camera app takes it). */
    private fun takePhoto() {
        val file = try {
            val dir = File(activity.cacheDir, "capture").apply { mkdirs() }
            File.createTempFile("scan-", ".jpg", dir)
        } catch (e: Exception) {
            Log.w(TAG, "No scan file: ${e.javaClass.simpleName}")
            null
        }
        val uri = file?.let {
            try {
                FileProvider.getUriForFile(activity, "${activity.packageName}.files", it)
            } catch (e: IllegalArgumentException) {
                null
            }
        }
        if (file == null || uri == null) {
            file?.delete()
            failPhotos(Scan.Status.ERROR)
            return
        }
        photoTarget = file to uri
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, uri)
            clipData = ClipData.newRawUri("", uri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            cameraLauncher.launch(intent)
        } catch (_: ActivityNotFoundException) {
            photoTarget = null
            file.delete()
            if (photos.isEmpty()) failPhotos(Scan.Status.UNSUPPORTED) else finishPhotos()
        }
    }

    private fun askForNextPage() {
        if (activity.isFinishing || activity.isDestroyed) return
        if (!Scan.canAddPhoto(photos.size, photos.sumOf { it.length() })) {
            finishPhotos()
            return
        }
        AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.scan_page_taken, photos.size))
            .setMessage(R.string.scan_page_message)
            .setPositiveButton(R.string.scan_next_page) { _, _ -> takePhoto() }
            .setNegativeButton(R.string.scan_finish) { _, _ -> finishPhotos() }
            .setCancelable(false)
            .show()
    }

    private fun finishPhotos() {
        val taken = photos.toList()
        photos.clear()
        if (taken.isEmpty()) {
            send(resultMessage(takeRequest(), Scan.Status.CANCELLED, Scan.Method.CAMERA))
            return
        }
        val req = takeRequest()
        val sources = taken.mapIndexed { i, f -> Uri.fromFile(f) to Scan.photoName(i) }
        deliver(req, Scan.Method.CAMERA, sources, "image/jpeg") { taken.forEach { it.delete() } }
    }

    private fun failPhotos(status: Scan.Status) {
        photos.forEach { it.delete() }
        photos.clear()
        send(resultMessage(takeRequest(), status, Scan.Method.CAMERA))
    }

    // ------------------------------------------------------------ to the page

    /** Reads the files (off the main thread) and sends them to the page. */
    private fun deliver(req: Pair<String, String?>, method: Scan.Method, sources: List<Pair<Uri, String>>, type: String, cleanup: () -> Unit = {}) {
        io.execute {
            val status: Scan.Status
            val files = ArrayList<Attachment>()
            try {
                val sizes = ArrayList<Long>()
                for ((uri, name) in sources) {
                    val bytes = activity.contentResolver.openInputStream(uri)?.use { MainActivity.readLimited(it, Scan.MAX_FILE_BYTES.toInt()) }
                    sizes += bytes?.size?.toLong() ?: (Scan.MAX_FILE_BYTES + 1)
                    if (bytes == null || !Scan.fits(sizes)) break
                    files += Attachment(name, type, bytes)
                }
                status = if (files.size == sources.size && Scan.fits(sizes)) Scan.Status.OK else Scan.Status.TOO_LARGE
            } catch (e: Exception) {
                Log.w(TAG, "Scan not readable: ${e.javaClass.simpleName}")
                main.post { send(resultMessage(req, Scan.Status.ERROR, method)) }
                return@execute
            } finally {
                cleanup()
            }
            val message = resultMessage(req, status, method, if (status == Scan.Status.OK) files else emptyList())
            main.post { send(message) }
        }
    }

    private fun toast(res: Int) = Toast.makeText(activity, res, Toast.LENGTH_SHORT).show()

    private companion object {
        const val TAG = "Rave"
        const val INSTALL_TIMEOUT_MS = 90_000L
    }
}
