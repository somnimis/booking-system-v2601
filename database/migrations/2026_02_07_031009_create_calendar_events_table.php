<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('calendar_events', function (Blueprint $table) {
            $table->bigIncrements('event_id'); // PK auto-increment
            $table->string('event_name');
            $table->unsignedBigInteger('event_type_id')->nullable();
            $table->text('description')->nullable();
            $table->date('start_date');
            $table->time('start_time');
            $table->date('end_date');
            $table->time('end_time');
            $table->boolean('all_day')->default(false);
            $table->timestamps();

            // === Indexes === //
            $table->index(['event_type_id']);                 // for filtering by type
            $table->index(['event_name']);                  // for searching by name
            $table->index(['start_date', 'end_date']);      // for date range queries (calendar view)

            // Foreign Keys
            $table->foreign('event_type_id')
                ->references('event_type_id')
                ->on('event_types')
                ->restrictOnDelete();

        });
    }

    public function down(): void
    {
        Schema::dropIfExists('calendar_events');
        DB::statement('DROP TYPE IF EXISTS calendar_events_event_type');
    }
};
