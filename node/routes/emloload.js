var express = require('express');
var router  = express.Router();
var async   = require('async');
var _       = require('underscore');
// Postgresql database
var pg = require('pg');

var doRepositories = require('./repoload');
var doWorkRecord = require('./workload');
var doRecord = require('./emloload.inc/record.inc.js');
var workMap  = require('./emloload.inc/workmap.inc.js');
var locationMap  = require('./emloload.inc/locationmap.inc.js');

//console.log(config.conString);

//require the module
var mm = require('../data/sql/emlo_ouls_sql1');
var cofk_collect_upload        = mm.cofk_collect_upload;
var cofk_collect_work          = mm.cofk_collect_work;
var cofk_collect_manifestation = mm.cofk_collect_manifestation;
var cofk_collect_institution   = mm.cofk_collect_institution;
var cofk_collect_location      = mm.cofk_collect_location;
var cofk_collect_person        = mm.cofk_collect_person;

router.get('/flush/:upload_uuid', function(req, res, next) {
     console.log("log: emloload: Call find Upload");
     doSeries(req, res, next);
});      

router.post('/flush/:upload_uuid', function(req, res, next) {
  console.log("log: emloload: Post find Upload");
  req.setTimeout(500000); // This can take ages...
  doSeries(req, res, next);
});      

// Uploads run one at a time. The upload helpers (here, in workload.js and in
// emloload.inc/record.inc.js) all use the global `client`, so a second upload
// starting while one is running would replace its connection and mix the two
// transactions. Each upload waits in this queue until the previous one has
// committed or rolled back.
var uploadQueue = [];
var uploadRunning = false;

global.doSeries = function(req, res, next) {
	uploadQueue.push({ req: req, res: res, next: next });
	if (uploadRunning) {
		console.log("log: upload queued behind a running upload; waiting:", uploadQueue.length);
	}
	runNextUpload();
};

function runNextUpload() {
	if (uploadRunning || uploadQueue.length === 0) {
		return;
	}
	uploadRunning = true;

	var job = uploadQueue.shift();
	var released = false;
	function release() {
		if (released) {
			return;
		}
		released = true;
		uploadRunning = false;
		runNextUpload();
	}

	try {
		runUpload(job.req, job.res, job.next, release);
	}
	catch (err) {
		release();
		job.next(err);
	}
}

function runUpload(req, res, next, done) {
	var locals = { "upload_uuid" : req.params.upload_uuid};

	client = new pg.Client(config.conString);
	client.connect();



	async.series(
		[
			// Start a transcation
			function( callbackDone ) {
				client.query('BEGIN', function(err) {
					callbackDone(err);
				});
			},

			// Find upload by Id
			function(callback) {
				console.log("log: dofindUpload");

				dofindUpload( locals.upload_uuid, function(err, upload) {
				    if (err) {
					    return callback(err);
				    }
				    locals.upload = upload;
				    locals.upload_name = upload.upload_name;
				    callback();
				});
			},

			// Find Upload in PG
			function(callback) {
				console.log("log: dofindUploadPG");
				dofindUploadPG( locals.upload_uuid, function(err, result) {
				    if (err) {
					    return callback(err);
				    }
				    locals.result = result;
				    callback();
				});
			},

			// doinsertUpload
			function(callback) {
				console.log( "log: doinsertUpload" );
				doinsertUpload( locals, function(err, result) {
				    if (err) {
					    return callback(err);
				    }
				    locals.pgUploadId = result;
				    locals.upload.upload_id = result;
				    callback();
				});
			},

			// doRepositories
			function(callback) {
				console.log("log: doRepositories");
				doRepositories( locals,  function(err) {
				    if (err) { return callback(err); }
				    callback();
				});
			},

			// processUpload
			function(callback) {
				console.log("log: processUpload");
				processUpload( locals, function( err ) {
				    if (err) {
					    return callback(err);
				    }
				    callback();
				});
			},

	        // doWorkRecord
	        function(callback) {
	            console.log("log: doWorkRecord");
	            locals.mapping = {
	                "collection" : Work,
	                "pgTable"  : cofk_collect_work,
	                "pgMap"    : doPgWorkSqlMap
	            };
	            doWorkRecord( locals, function(err) {
	                    if (err) {
		                    return callback(err);
	                    }
	                    callback();
	                }
	            );
	        },

	        // Clean up unused (hanging) people/places etc
	        function(callback) {
	            console.log("log: doCleanup");

	            doCleanup( locals.upload, function(err) {
	                callback(err);
	            } );
	        }
	    ],

		// Series complete.
	    function( err ) {

		    if( err ) {
			    client.query( 'ROLLBACK', function() {

				var errorString = "UPLOAD ERROR: " + err.message + " <br/><hr/>" + err.detail;

				console.log("log: ROLLED BACK POSTGRES.");
				console.error( errorString );
				client.end();
				done();

				if (req.xhr) {
				    res.status(500).send({"error": errorString});
				    return;
				}
				else {
				    return next(err);
				}
			    });
		    }
		    else {
			    client.query('COMMIT', function(err) {
			        if(err) {
                        var errorString = "UPLOAD ERROR <br/><hr/>" + err.detail;
                        console.log(err)
                        client.end();
                        done();

                        if (req.xhr) {
                            res.status(500).send({"error": errorString});
                            return;
                        }
                        else {
                            return next(err);
                        }
			        }
			        else {
                        console.log("log: COMMITTED POSTGRES.");
                        console.log('doSeries finished\n', locals.mapping.collection.modelName);

                        client.end();
                        done();

                        res.json({"status": "done", "data": locals.upload});
				    }
			    });
		    }

	    }
	);
}

function dofindUpload(uuid, callback) {
  //
  // Get upload model from uuid (upload_uuid)
  //

  console.log("log: Get(2) Request for Upload transfer: ", uuid);
  Upload.findById(
    uuid,
    function(err, upload) {
	    if (err) { return callback(err) }
	           //Check that an upload was found
	    if (!upload) {
	      console.log("log: dofindUpload -1",uuid);
	      return callback(new Error('No upload with uuid '+uuid+' found.'));
	    }
	    console.log("log: dofindUpload -2",uuid);
	    callback(null, upload);
    }
  );
}

function dofindUploadPG(uuid, callback) {
  //
  // Check for Upload in PG database
  //

  console.log("log: dofindUploadPG","\nuuid:",uuid);
  
  var q = cofk_collect_upload
  .select(cofk_collect_upload.star())
  .from(cofk_collect_upload)
  .where(
    cofk_collect_upload._id.equals(uuid)
  )
  .toQuery();
  
  console.log("log: query :",q); //SELECT "user".* FROM "user"
    
  //query is parameterized by default
  var query = client.query( q );
  var rows = []; //example1. method

  query.then(function(r, s) {
    console.log("log: dofindUploadPG  -- " ,r.rowCount + ' rows were received');
    callback(null, r);
    }, callback);
  
}

function doinsertUpload(data, callback) {
  //
  // Create or update if we already have this upload in collect.
  //

  console.log("log: doinsertUpload Received with data"  , "\nrows\n[" , data.result.rows[0] , "]\nCount\n[" , data.result.rows.length  , "]\nUpload\n" , data.upload );

  var q,obj = doPgSqlMap(cofk_collect_upload, data.upload);

  obj._id = data.upload['_id'].toString() ;

  // This is overwritten to a late change in instruction and upload name is ignored for now.
  obj.upload_description = data.upload['upload_name'] ;
  //obj['upload_name'] = data.upload['upload_description'] ;

  obj.upload_timestamp = (obj.upload_timestamp == null) ? new Date() : obj.upload_timestamp ;
  obj.upload_status = (obj.upload_status < 1) ? 1 : obj.upload_status ;

  delete obj.upload_id;

  var pgUploadId;
  if (data.result.rows < 1) { // i.e. equal to zero...!?
    // Required by site-edit-2 and has no database default. Uploads from here are always works.
    obj.upload_type = 'work';
    console.log('upload for insert \n',obj);  
    q = cofk_collect_upload
    .insert(obj)
    .returning(cofk_collect_upload.star())
    .toQuery();
    
    console.log("log: query :",q);
    var query = client.query( q );

    query.then(function(result, s) {
      console.log("log: doinsertUpload row insert Responded with " , result , "\n");
      pgUploadId = result.rows[0].upload_id;
      callback(null, pgUploadId);
    }, callback);
  } else {
    console.log('upload for update \n',obj);
    pgUploadId = data.result.rows[0].upload_id;
    q = cofk_collect_upload
    .update(obj)
    .where(
      cofk_collect_upload._id.equals(obj._id)
    )
    .toQuery();
    //query is parameterized by default
    console.log("log: query :",q); 
    var query = client.query( q );

    query.then(function(result, s) {
      console.log("log: doupsertUpload end update Responded with " , result , "\n");
      callback(null, pgUploadId)
    }, callback);
  }
  //dofindWorkbyUpload(req, res);  // this moved to insert/update
}

global.processUpload = function(data, callback) {
  //
  // Loop around creating the objects we need in the postgress collect table
  //
  var locals = data;
  var mappings = { };
  mappings["Institution"] = { 
    "collection" : Institution,
    "pgTable"    : cofk_collect_institution,
    "pgMap"      : doPgSqlMap
  };
  mappings["Location"] = { 
    "collection" : Location,
    "pgTable"    : cofk_collect_location,
    "pgMap"      : doPgLocSqlMap
  };
  mappings["Person"] = {
    "collection" : Person,
    "pgTable"    : cofk_collect_person,     
    "pTable"     : mm.cofk_union_person,
    "person_id"  : "person_id",
    "pgGetId"    : doGetPersonId,
    "pgMap"      : doPgPersonSqlMap
  };
  mappings["Work"] = {
    "collection" : Work,
    "pgTable"  : cofk_collect_work,
//    "pgMap"    : doPgSqlMap
    "pgMap"    : doPgWorkSqlMap
  };
  mappings["Manifestation"] = {
    "collection" : Manifestation,
    "field"      : "manifestation",
    "field_key"  : "manifestation_id",
    "pgTable"    : cofk_collect_manifestation,
    "pgMap"      : doPgSqlMap
  };
  
  var procTab = [
    "Institution",
    "Location",
    "Person",
    "Work",
    "Manifestation"
  ];
  
  async.eachSeries(
    //doArray
    procTab,
    function(item, callback) {
      locals.mapping = mappings[item];
      console.log("log: doMapping -0 ",item,locals.mapping.collection.modelName);
      doRecord(
        locals, 
        function(err, records) {
          if (err) {
          	return callback(err);
          }
          console.log("log: doMapping -1 ",locals.mapping.collection.modelName);
          locals.records = records;
          callback();
        }
      );
    },
    function(err) {
      if (err) { return callback(err); }

      console.log('doProcess(Institution,Location,Person,Work,Manifestation) \n');  
      callback();
    }
  );  
};

global.toPg = function(x) {
  //
  // Convert javascript values to postgress
  //
  switch (x) {
    case undefined :
      return "";
    case true :
      return 1;
    case false :
      return 0;
    default:
      return x;
  }
};

global.doPgSqlMap = function( table, data ) {
  //
  // Create an object with column name members
  //
  console.log("log: process doPgSqlMap ");
  var columns = table.columns,
    name, value,
    obj = {};

  for (var i=0;i<columns.length;i++) {
    name = columns[i].name;
    value = data[name];

    if ( value !== undefined ) {

      if (name !== 'image_filenames') {
        obj[name] = toPg(value);
      }
      else {
        // nulling image_filenames from manifestation
        obj[name] = null;
      }
    }
  }

  return obj;
};

// Required by site-edit-2 and have no database default. The collect tool doesn't record them.
var personFlourishedFlags = [
  "flourished_inferred",
  "flourished_uncertain",
  "flourished_approx"
];

global.doPgPersonSqlMap = function(table, data) {
  var obj = doPgSqlMap(table, data);

  personFlourishedFlags.forEach(function(name) {
    if (obj[name] === undefined || obj[name] === null) {
      obj[name] = 0;
    }
  });

  return obj;
};

global.doPgLocSqlMap = function(table, data ) {
  console.log("log: process doPgLocSqlMap ", data);
  var x = table.columns;
  var theName, theValue ;
  var obj = {};
  var i = 0;
  console.log("log: locationMap ",locationMap);
  for ( theName in locationMap ){
    theValue = data[locationMap[theName]];
    if ( theValue !== undefined ) {
      obj[theName] = toPg(theValue) ;
    }
  }
  return obj;
};

global.doPgWorkSqlMap = function(table, data ) {

  var theName, theValue ;
  var obj = {};

  for ( theName in workMap ){

    theValue = data[workMap[theName]];

    if ( theValue  !== undefined && workPlaceFlds.indexOf(theName) > -1 ) {

      if( theValue.length && theValue.length > 0 ) {
          theValue = theValue[0].location_id;
      }
      else {
          // Setting to null means we get a NULL value in the database (i.e. it will update anything that may be set already)
          // MATTT: TODO: Should we be setting all the values which are undefined to null also?
          theValue = null;
      }
    }

    if ( theValue !== undefined ) {

      obj[theName] = toPg(theValue) ;
      if ( workNumericFlds.indexOf(theName) > -1 ){
        obj[theName] = (obj[theName] === "") ? null : obj[theName] ;
      }
    }
  }

  return obj;
};

global.doGetPersonId = function(table, data, callback) {
  console.log("log: doGetPersonId -",data.iperson_id);
  // Find person_id for existing person

	if( data.iperson_id === 915121 ) {
		data.iperson_id = 915119;
		data.union_iperson_id = 915119;
		var stop = 1;
	}

  var q = table
  .select(table.person_id)
  .from(table)
  .where( table.iperson_id.equals(data.iperson_id) )
  .toQuery();
  
  client.query( q , function(error, result) {
    if(error) { return callback(error); }
    console.log('doGetPersonId ',result.rows.length + ' person_id rows were received');
    if (result.rows.length < 1) {
      data.person_id = null;
    } else {
      data.person_id = result.rows[0].person_id;
    }
    console.log("log: data.person_id:",data.person_id);
    callback(null, data);
  });
};


global.doCleanup = function( uploadData, callbackComplete ) {

    async.series(
        [
            function( callbackStepDone ) {
                doCleanupPeople( uploadData.upload_id, function( error ) {
                    callbackStepDone( error );
                })
            },
            function( callbackStepDone ) {
                doCleanupLocations( uploadData.upload_id, function( error ) {
                    callbackStepDone( error )
                })
            }
        ],

        function( error ) {
            callbackComplete( error );
        }
    );
};

global.doCleanupLocations = function( uploadId, callbackComplete ) {

    var links = [];

    async.series(
        [

            function( callbackDone ) {
                // Destinations
                var q = mm.cofk_collect_destination_of_work
                    .select( mm.cofk_collect_destination_of_work.location_id )
                    .where(
                    mm.cofk_collect_destination_of_work.upload_id.equals( uploadId )
                )
                    .toQuery();

                var query = client.query( q );
                query.then(function(result, s) {
                    result.rows.forEach(function(s) { links.push(s.location_id) });
                  callbackDone();
                }, callbackDone);

            },
            function( callbackDone ) {
                // Origins
                var q = mm.cofk_collect_origin_of_work
                    .select( mm.cofk_collect_origin_of_work.location_id )
                    .where(
                    mm.cofk_collect_origin_of_work.upload_id.equals( uploadId )
                )
                    .toQuery();

                var query = client.query( q );
                query.then(function(result, s) {
                    result.rows.forEach(function(s) { links.push(s.location_id) });
                  callbackDone();
                }, callbackDone);

            },
            function( callbackDone ) {
                // Locations mentioned
                var q = mm.cofk_collect_place_mentioned_in_work
                    .select( mm.cofk_collect_place_mentioned_in_work.location_id )
                    .where(
                    mm.cofk_collect_place_mentioned_in_work.upload_id.equals( uploadId )
                )
                    .toQuery();

                var query = client.query( q );
                query.then(function(result, s) {
                    result.rows.forEach(function(s) { links.push(s.location_id) });
                  callbackDone();
                }, callbackDone);

            }
        ],
        function( error ) {
            if (!error) {
                doCleanupObjects( _.uniq( links ), cofk_collect_location, "location_id", uploadId, function( error ) {
                    callbackComplete( error );
                } )
            }
            else {
                callbackComplete( error );
            }
        }
    );

};

global.doCleanupPeople = function( uploadId, callbackComplete ) {
    var
        mainTable = cofk_collect_person,
        linkTables = [
            mm.cofk_collect_author_of_work,
            mm.cofk_collect_addressee_of_work,
            mm.cofk_collect_person_mentioned_in_work
        ],
        mainField  = "iperson_id";

    var links = [];
    async.eachSeries(
        linkTables, // TODO: We could probably UNION the data rather than making several database selects, the query syntax gets awkward though...
        function( table, callbackDone ) {
            // Get a list of all the people links to author, addressee or mentioned
            var q = table
                .select( table[mainField] )
                .where(
                table.upload_id.equals( uploadId )
            )
                .toQuery();

                var query = client.query( q );
                query.then(function(result, s) {
                  result.rows.forEach(function(s) { links.push(s[mainField])});
                  callbackDone();
                }, callbackDone);

        },
        function( error ) {
            if (!error) {
                doCleanupObjects( _.uniq( links ), mainTable, mainField, uploadId, function( error ) {
                    callbackComplete( error );
                } );
            }
            else {
                callbackComplete( error );
            }
        }
    );

};

global.doCleanupObjects = function( linksUnique, mainTable, mainField, upload_id, callbackComplete ) {

    // check for objects in this upload that are no longer linked. (i.e. the link has been removed)
    // then remove them

   //
    // Now get the list of objects in this upload
    //
    var q = mainTable
        //.select( mainTable[mainField] )
        .select( 'id' )
        .where(
        mainTable.upload_id.equals( upload_id )
        )
        .toQuery();

    var ids = [];

    var query = client.query( q );
    query.then(function(result, s) {
      async.eachSeries(
                _.uniq( result.rows.map(function(s) { return s['id']})),
                function( id, callbackDone ) {
                    if( linksUnique.indexOf( id, 0 ) === -1 ) {
                        // Not found, we need to remove this row from mainTable
                        console.log("Delete row " + id);

                        const delete_query = {
                          text: 'DELETE FROM ' + mainTable._name + ' WHERE upload_id=$1 AND id=$2',
                          values: [upload_id, id],
                        }


                        // For some reason I got a problem with callbackDone() being called by both "end" and "error"
                        // (which is supposed to be impossible), I think there may have been a timing issue... somehow, breaking an already ended query...
                        // Anyway, making this async seriel seems to have fixed the problem...
                        var query = client.query( delete_query );
                        query.then(function(result, s) {
                            console.log("Finished row " + id, result.rowCount);
                            callbackDone();
                                }, callbackDone);
                    }
                    else {
                        callbackDone();
                    }
                },
                function( error ) {
                    callbackComplete( error );
                });
        }, callbackComplete);
};

var workNumericFlds = [
  "date_of_work_std_year",
  "date_of_work_std_month",
  "date_of_work_std_day",
  "date_of_work2_std_year",
  "date_of_work2_std_month",
  "date_of_work2_std_day"
];

var workPlaceFlds = [
  "origin_id",
  "destination_id"
];



/*  note for RG how to generate the sql mapping schemas from postgresql
eurodevadmin@euro-dev1:~/www/node.198/emlocollect/data/sql$ !2038
node-sql-generate --include-schema --dsn "postgres://cofkrenhart:Sperry95@192.168.56.1/ouls" --schema "public" > emlo_ouls_sql1.js
eurodevadmin@euro-dev1:~/www/node.198/emlocollect/data/sql$
*/
module.exports = router;
