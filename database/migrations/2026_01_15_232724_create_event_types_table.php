<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * event_types — lookup table for calendar_events.event_type.
 *
 * Replaces the old calendar_events.event_type ENUM. Adding a new type
 * later is a row insert (no schema change), which is why we moved off
 * the enum for scalability.
 *
 * color_code is a hex string (same convention as form_statuses.color_code)
 * so the badge color lives in one place (DB) and the frontend just reads it.
 *
 * Seeded in this migration (not a separate seeder class) because these
 * are structural defaults — the app expects them to exist. Future types
 * can be added via a new data migration or admin UI.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('event_types', function (Blueprint $table) {
            $table->id('event_type_id');
            $table->string('event_type_name', 50)->unique();
            $table->string('color_code', 20)->nullable();
            $table->timestamps();
        });

        DB::table('event_types')->insert([
            ['event_type_name' => 'Event',        'color_code' => '#854fb8', 'created_at' => now(), 'updated_at' => now()],
            ['event_type_name' => 'Holiday',      'color_code' => '#99785a', 'created_at' => now(), 'updated_at' => now()],
            ['event_type_name' => 'Maintenance',  'color_code' => '#d45461', 'created_at' => now(), 'updated_at' => now()],
            ['event_type_name' => 'Academic',     'color_code' => '#4872a8', 'created_at' => now(), 'updated_at' => now()],
        ]);
    }

    public function down(): void
    {
        Schema::dropIfExists('event_types');
    }
};