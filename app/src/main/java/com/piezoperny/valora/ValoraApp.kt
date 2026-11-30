package com.piezoperny.valora

import android.app.Application
import com.piezoperny.valora.data.local.ValoraDatabase

class ValoraApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // Ensure database & default categories are initialized on startup
        ValoraDatabase.getInstance(this)
    }
}
