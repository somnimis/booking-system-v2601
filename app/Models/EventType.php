<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * EventType — lookup row for calendar_events.event_type_id.
 * color_code is a hex string consumed by the frontend badge renderer.
 */
class EventType extends Model
{
    protected $table = 'event_types';
    protected $primaryKey = 'event_type_id';

    protected $fillable = [
        'event_type_name',
        'color_code',
    ];

    public function calendarEvents()
    {
        return $this->hasMany(CalendarEvent::class, 'event_type_id', 'event_type_id');
    }
}