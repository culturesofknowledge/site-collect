
var userHelper = {
    loggedIn : function( session ) {
        return session !== null && session.loggedIn === true && session.user ;
    },

    loggedInAsAdmin : function( session ) {
        return userHelper.loggedInAs( session, ["admin"] );
    },
    loggedInAsReviewer : function( session ) {
        return userHelper.loggedInAs( session, ["reviewer"] );
    },
    loggedInAsEditor : function( session ) {
        return userHelper.loggedInAs( session, ["editor"] );
    },

    loggedInAs : function( session, roles ) {
        if ( !userHelper.loggedIn(session) || !session.user.roles ) {
            return false;
        }

        // Every one of the given roles must be among the user's roles.
        return roles.every( function( role ) {
            return session.user.roles.indexOf( role ) !== -1;
        } );
    },

    // Express middleware: let a request through only if the user is logged in
    // (any role). The login and logout pages stay open. Page requests are sent to
    // the login page; AJAX requests get a 401, since a redirect would hand them
    // the login form's HTML.
    requireLogin : function( req, res, next ) {
        if ( userHelper.loggedIn( req.session ) || OPEN_PATHS.indexOf( req.path ) !== -1 ) {
            return next();
        }
        if ( req.xhr || req.originalUrl.indexOf( '/api/' ) === 0 ) {
            return res.status( 401 ).json( { error: 'Not logged in' } );
        }
        return res.redirect( '/user/login' );
    }
};

// The user router is mounted at both "/" and "/user", so both spellings are open.
var OPEN_PATHS = [ '/login', '/user/login', '/logout', '/user/logout' ];

module.exports = userHelper;